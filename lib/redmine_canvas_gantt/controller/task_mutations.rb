module RedmineCanvasGantt
  module Controller
    module TaskMutations
      # PATCH /projects/:project_id/canvas_gantt/tasks/:id.json
      def update
        issue = Issue.visible.find(params[:id])
        return unless ensure_issue_in_scope(issue)
        return unless ensure_issue_editable(issue)

        task_attributes = permitted_task_params
        intent = draft_task_intent.merge(task_attributes.to_h.symbolize_keys)
        if stale_draft_revision?(issue, intent)
          render_stale_revision_conflict(issue)
          return
        end
        intent = preprocess_draft_intent(issue, intent)
        return if performed?

        result = issue_mutation_service.update(
          issue: issue,
          intent: intent,
          parent_issue_id_provided: requested_parent_issue_id_provided?,
          requested_parent_issue_id: requested_parent_issue_id
        )

        case result.status
        when :invalid
          render_draft_evaluation_failure(result.evaluation, issue)
        when :save_failed
          render json: { errors: result.errors }, status: :unprocessable_entity
        when :parent_linkage_failed
          render json: {
            errors: [canvas_gantt_l(:error_canvas_gantt_parent_linkage_failed)],
            parent_id: issue.parent_id
          }, status: :unprocessable_entity
        when :ok
          render json: mutation_response(
            status: 'ok',
            completeness: 'partial',
            entity: data_payload_builder.build_task_state(issue),
            revision: issue.lock_version,
            invalidated_entity_ids: [issue.id, result.previous_parent_id, issue.parent_id]
          ).merge(
            lock_version: issue.lock_version,
            task_id: issue.id,
            parent_id: issue.parent_id,
            sibling_position: 'tail'
          )
        end
      rescue ActiveRecord::StaleObjectError
        remote_issue = Issue.visible.find_by(id: params[:id])
        render json: mutation_response(
          status: 'conflict',
          completeness: 'partial',
          entity: remote_issue && data_payload_builder.build_task_state(remote_issue),
          revision: remote_issue&.lock_version
        ).merge(error: canvas_gantt_l(:error_canvas_gantt_conflict_reload)), status: :conflict
      rescue ActiveRecord::RecordNotFound
        render json: mutation_failure_response(
          error: canvas_gantt_l(:error_canvas_gantt_task_not_found),
          kind: 'not_found',
          resource_role: 'target',
          resource_type: 'task',
          resource_id: params[:id]
        ), status: :not_found
      end

      # POST /projects/:project_id/canvas_gantt/schedule_mutation.json
      def schedule_mutation
        operation_id = params[:operation_id].to_s
        if operation_id.blank?
          render json: { error: canvas_gantt_l(:error_canvas_gantt_operation_id_required) }, status: :unprocessable_entity
          return
        end

        result = schedule_mutation_coordinator.call(
          operation_id: operation_id,
          base_revisions: params[:base_revisions] || {},
          changes: params[:changes] || [],
          resolution: params[:resolution],
          date_placement_mode: parse_date_placement_mode(params[:date_placement_mode])
        )
        errors = Array(result.errors).map do |error|
          error == :invalid_dates ? canvas_gantt_l(:error_canvas_gantt_invalid_dates) : error
        end
        response = {
          status: result.status.to_s,
          operation_id: operation_id,
          completeness: result.status == :ok ? 'complete' : 'partial',
          entities: result.entities,
          revisions: result.revisions,
          invalidated_entity_ids: result.invalidated_entity_ids,
          **(result.resolution_context ? { resolution_context: result.resolution_context } : {}),
          **(result.adjustments ? { adjustments: result.adjustments } : {}),
          **(errors.present? ? { errors: errors } : {}),
          **(result.conflict ? { conflict: result.conflict } : {}),
          **(result.conflicts ? { conflicts: result.conflicts } : {}),
          **(result.failure ? { failure: result.failure } : {})
        }
        render json: response, status: {
          ok: :ok,
          conflict: :conflict,
          validation_error: :unprocessable_entity,
          forbidden: :forbidden,
          not_found: :not_found
        }.fetch(result.status, :internal_server_error)
      rescue ActionController::ParameterMissing, ArgumentError
        render json: { status: 'validation_error', error: canvas_gantt_l(:error_canvas_gantt_invalid_parameters) }, status: :unprocessable_entity
      rescue => error
        render_internal_error(error)
      end

      # DELETE /canvas_gantt/tasks/:id.json
      def destroy_task
        issue = Issue.visible.find(params[:id])
        return unless ensure_issue_in_scope(issue)
        return unless ensure_issue_deletable(issue)

        result = issue_mutation_service.destroy(issue: issue)
        render json: mutation_response(
          status: 'ok',
          completeness: 'partial',
          invalidated_entity_ids: [issue.id, result.parent_id],
          deleted_entity_ids: [issue.id]
        )
      rescue ActiveRecord::RecordNotFound
        render json: mutation_failure_response(
          error: canvas_gantt_l(:error_canvas_gantt_task_not_found),
          kind: 'not_found',
          resource_role: 'target',
          resource_type: 'task',
          resource_id: params[:id]
        ), status: :not_found
      end

      # POST /projects/:project_id/canvas_gantt/subtasks/bulk.json
      def bulk_create_subtasks
        parent_issue = Issue.visible.find(params[:parent_issue_id])
        return unless ensure_issue_in_scope(parent_issue, resource_role: 'reference', resource_type: 'parent_task')
        return unless ensure_issue_in_operation_scope(parent_issue, resource_role: 'reference', resource_type: 'parent_task')

        unless bulk_subtask_creator.allowed?(parent_issue)
          render json: { error: canvas_gantt_l(:error_canvas_gantt_permission_denied) }, status: :forbidden
          return
        end

        subtasks = params[:subtasks]
        subjects = Array(params[:subjects])
        if subtasks.blank? && subjects.empty?
          render json: { error: canvas_gantt_l(:error_canvas_gantt_subjects_non_empty_array) }, status: :unprocessable_entity
          return
        end

        result = bulk_subtask_creator.call(parent_issue: parent_issue, subjects: subjects, subtasks: subtasks)
        created_ids = Array(result[:results] || result['results']).filter_map do |entry|
          entry[:issue_id] || entry['issue_id'] if entry.respond_to?(:[])
        end
        render json: mutation_response(status: 'ok', completeness: 'partial', invalidated_entity_ids: [parent_issue.id] + created_ids).merge(result)
      rescue ActiveRecord::RecordNotFound
        render json: mutation_failure_response(
          error: canvas_gantt_l(:error_canvas_gantt_parent_task_not_found),
          kind: 'not_found',
          resource_role: 'reference',
          resource_type: 'parent_task'
        ), status: :not_found
      end

      # GET /projects/:project_id/canvas_gantt/subtasks/trackers.json
      def subtask_trackers
        parent_issue = Issue.visible.find(params[:parent_issue_id])
        return unless ensure_issue_in_scope(parent_issue, resource_role: 'reference', resource_type: 'parent_task')
        return unless ensure_issue_in_operation_scope(parent_issue, resource_role: 'reference', resource_type: 'parent_task')

        render json: {
          trackers: parent_issue.project.trackers.map { |tracker| { id: tracker.id, name: tracker.name } }
        }
      rescue ActiveRecord::RecordNotFound
        render json: mutation_failure_response(
          error: canvas_gantt_l(:error_canvas_gantt_parent_task_not_found),
          kind: 'not_found',
          resource_role: 'reference',
          resource_type: 'parent_task'
        ), status: :not_found
      end

      private

      def permitted_task_params
        params.require(:task).permit(*(CanvasGanttsController::TASK_PERMITTED_ATTRIBUTES + [{ custom_field_values: {} }]))
      end

      def raw_task_intent
        params.require(:task).to_unsafe_h.transform_keys(&:to_sym)
      end

      def draft_task_intent
        raw_task_intent
      end

      def preprocess_draft_intent(issue, intent)
        normalized_intent = intent.to_h.symbolize_keys
        mode = normalized_intent.delete(:date_update_mode)
        date_placement_mode = parse_date_placement_mode(normalized_intent.delete(:date_placement_mode))
        calendar_project = nil
        needs_authorized_target_context = normalized_intent.key?(:parent_issue_id) ||
                                          normalized_intent.key?(:start_date) ||
                                          normalized_intent.key?(:due_date)

        if normalized_intent.key?(:project_id) && needs_authorized_target_context
          target_project_id = Integer(normalized_intent[:project_id], exception: false)
          return normalized_intent unless target_project_id

          if target_project_id != issue.project_id
            calendar_project = task_date_calendar_project(issue, normalized_intent)
            # Keep the evaluator's established permission/invalid-target error contract,
            # but do not inspect parent or calendar state for an unauthorized target.
            return normalized_intent unless calendar_project
          end
        end

        if normalized_intent.key?(:parent_issue_id)
          load_parent_issue(issue, normalized_intent[:parent_issue_id])
          return normalized_intent if performed?
        end

        return normalized_intent unless normalized_intent.key?(:start_date) || normalized_intent.key?(:due_date)

        calendar_project ||= issue.project

        return normalized_intent unless normalize_task_date_attributes!(
          normalized_intent,
          issue,
          project: calendar_project,
          mode: parse_date_update_mode(mode),
          date_placement_mode: date_placement_mode
        )

        normalized_intent
      end

      def normalize_task_date_attributes!(task_attributes, issue, project: issue.project, mode: requested_date_update_mode, date_placement_mode: requested_date_placement_mode)
        return true unless task_attributes.key?(:start_date) || task_attributes.key?(:due_date)

        start_value = task_attributes.key?(:start_date) ? task_attributes[:start_date] : issue.start_date
        due_value = task_attributes.key?(:due_date) ? task_attributes[:due_date] : issue.due_date
        normalized = business_calendar_resolver.normalize_date_interval(
          start_date: start_value,
          due_date: due_value,
          changed_fields: task_attributes.slice(:start_date, :due_date).keys,
          project: project,
          mode: mode,
          date_placement_mode: date_placement_mode
        )
        unless normalized[:valid]
          render json: { errors: [canvas_gantt_l(:error_canvas_gantt_invalid_dates)] }, status: :unprocessable_entity
          return false
        end

        if task_attributes.key?(:start_date) && normalized[:start_date].present?
          task_attributes[:start_date] = normalized[:start_date]
        end
        if task_attributes.key?(:due_date) && normalized[:due_date].present?
          task_attributes[:due_date] = normalized[:due_date]
        end
        true
      end

      def requested_date_update_mode
        parse_date_update_mode(params.dig(:task, :date_update_mode))
      end

      def requested_date_placement_mode
        parse_date_placement_mode(params.dig(:task, :date_placement_mode))
      end

      def parse_date_update_mode(value)
        raw_mode = value.to_s
        %w[move resize_start resize_due direct_edit project_move legacy_unspecified].include?(raw_mode) ? raw_mode.to_sym : :legacy_unspecified
      end

      def parse_date_placement_mode(value)
        value.to_s == 'calendar_days' ? :calendar_days : :working_days
      end

      def task_date_calendar_project(issue, task_attributes)
        raw_project_id = task_attributes[:project_id] || task_attributes['project_id']
        target_project_id = Integer(raw_project_id, exception: false)
        return issue.project unless target_project_id && target_project_id != issue.project_id

        target = Project.visible.find_by(id: target_project_id)
        return nil unless target
        return nil unless current_view_scope[:scope_project_ids].map(&:to_i).include?(target.id.to_i)
        return nil unless mutation_authorization_policy.can_add_issue?(target)

        target
      end

      def requested_parent_issue_id_provided?
        task_params = params[:task]
        return false unless task_params.respond_to?(:key?)

        task_params.key?(:parent_issue_id) || task_params.key?('parent_issue_id')
      end

      def requested_parent_issue_id
        raw_parent_issue_id = params.dig(:task, :parent_issue_id)
        return nil if raw_parent_issue_id.blank?

        Integer(raw_parent_issue_id)
      rescue ArgumentError, TypeError
        nil
      end

      def load_parent_issue(source_issue, raw_parent_issue_id)
        parent_issue_resolver.call(
          source_issue: source_issue,
          raw_parent_issue_id: raw_parent_issue_id,
          issue_scope_checker: method(:mutation_scope_issue?),
          validation_error_renderer: lambda { |message_key|
            render json: { errors: [canvas_gantt_l(message_key)] }, status: :unprocessable_entity
          },
          not_found_renderer: lambda { |message_key|
            render json: mutation_failure_response(
              error: canvas_gantt_l(message_key),
              kind: 'not_found',
              resource_role: 'reference',
              resource_type: 'parent_task'
            ), status: :not_found
          }
        )
      end

      def issue_draft_evaluator
        RedmineCanvasGantt::IssueDraftEvaluator.new(
          current_user: User.current,
          project_scope_ids: current_view_scope[:scope_project_ids],
          authorization_policy: mutation_authorization_policy
        )
      end

      def schedule_mutation_coordinator
        RedmineCanvasGantt::ScheduleMutationCoordinator.new(
          current_user: User.current,
          project_scope_ids: current_view_scope[:scope_project_ids],
          payload_builder: data_payload_builder,
          calendar_resolver: business_calendar_resolver,
          authorization_policy: mutation_authorization_policy
        )
      end

      def bulk_subtask_creator
        @bulk_subtask_creator ||= RedmineCanvasGantt::BulkSubtaskCreator.new(
          current_user: User.current,
          authorization_policy: mutation_authorization_policy
        )
      end

      def parent_issue_resolver
        @parent_issue_resolver ||= RedmineCanvasGantt::ParentIssueResolver.new
      end

      def issue_mutation_service
        @issue_mutation_service ||= RedmineCanvasGantt::IssueMutationService.new(
          draft_evaluator: issue_draft_evaluator
        )
      end

      def render_draft_evaluation_failure(evaluation, issue)
        if evaluation.violations.any? { |entry| entry[:code] == 'permission_denied' }
          render json: { error: canvas_gantt_l(:error_canvas_gantt_permission_denied) }, status: :forbidden
          return
        end
        if evaluation.violations.any? { |entry| entry[:code] == 'stale_revision' }
          render_stale_revision_conflict(issue)
          return
        end

        render json: {
          status: 'validation_error',
          errors: evaluation.violations.map { |entry| entry[:message] },
          draft_contract: evaluation.draft_contract
        }, status: :unprocessable_entity
      end

      def stale_draft_revision?(issue, intent)
        normalized_intent = intent.to_h.symbolize_keys
        normalized_intent.key?(:lock_version) && normalized_intent[:lock_version].to_i != issue.lock_version.to_i
      end

      def render_stale_revision_conflict(issue)
        render json: mutation_response(
          status: 'conflict',
          completeness: 'partial',
          entity: data_payload_builder.build_task_state(issue),
          revision: issue.lock_version
        ).merge(error: canvas_gantt_l(:error_canvas_gantt_conflict_reload)), status: :conflict
      end
    end
  end
end
