module RedmineCanvasGantt
  module Controller
    module EditMeta
      # GET /projects/:project_id/canvas_gantt/tasks/:id/edit_meta.json
      def edit_meta
        render_edit_meta(intent: legacy_edit_meta_intent)
      rescue ActiveRecord::RecordNotFound
        render_edit_meta_not_found
      rescue => e
        render_internal_error(e)
      end

      # POST /projects/:project_id/canvas_gantt/tasks/:id/edit_meta/preview.json
      def edit_meta_preview
        render_edit_meta(intent: draft_task_intent, require_editable: true)
      rescue ActiveRecord::RecordNotFound
        render_edit_meta_not_found
      rescue => e
        render_internal_error(e)
      end

      private

      def build_field_editable(issue, editable)
        CanvasGanttsController::EDITABLE_FIELDS.each_with_object({}) do |field, result|
          result[field] = editable && issue.safe_attribute?(field.to_s)
        end
      end

      def inline_custom_fields_enabled?
        plugin_settings.fetch('inline_edit_custom_fields', '1').to_s == '1'
      end

      def edit_meta_payload_builder
        @edit_meta_payload_builder ||= RedmineCanvasGantt::EditMetaPayloadBuilder.new(current_user: User.current)
      end

      def render_edit_meta(intent:, require_editable: false)
        issue = Issue.visible.find(params[:id])
        return unless ensure_issue_in_scope(issue)
        return unless ensure_issue_editable(issue) if require_editable

        persisted_task = edit_meta_payload_builder.task_payload(issue)
        persisted_project_options = nil
        if intent.present?
          if stale_draft_revision?(issue, intent)
            evaluation = stale_draft_evaluation(issue, intent)
          else
            persisted_project_options = edit_meta_payload_builder.resolved_project_options(
              issue: issue,
              project_scope_ids: current_view_scope[:scope_project_ids]
            )
            intent = preprocess_draft_intent(issue, intent)
            return if performed?
            evaluation = issue_draft_evaluator.evaluate(issue: issue, intent: intent)
          end
        end
        if evaluation
          permission_violation = evaluation.violations.find { |entry| entry[:code] == 'permission_denied' }
          if permission_violation
            render json: { error: canvas_gantt_l(:error_canvas_gantt_permission_denied) }, status: :forbidden
            return
          end
        end

        persisted_project_options ||= edit_meta_payload_builder.resolved_project_options(
          issue: issue,
          project_scope_ids: current_view_scope[:scope_project_ids]
        )

        capability_issue = evaluation&.issue || issue
        editable = mutation_authorization_policy.can_edit_issue?(capability_issue)
        field_editable = build_field_editable(capability_issue, editable)
        custom_fields, custom_field_values = custom_field_extractor.extract_custom_fields(
          capability_issue,
          inline_custom_fields_enabled? && field_editable[:custom_field_values]
        )

        render json: edit_meta_payload_builder.build(
          issue: issue,
          persisted_task: persisted_task,
          editable: field_editable,
          custom_fields: custom_fields,
          custom_field_values: custom_field_values,
          permissions: @permissions,
          project_scope_ids: current_view_scope[:scope_project_ids],
          project_options: persisted_project_options,
          capability_issue: capability_issue,
          capability_context: edit_meta_capability_context(issue, capability_issue),
          draft_contract: evaluation&.draft_contract
        )
      end

      def legacy_edit_meta_intent
        {
          project_id: edit_meta_context_integer(:target_project_id),
          tracker_id: edit_meta_context_integer(:target_tracker_id),
          status_id: edit_meta_context_integer(:target_status_id)
        }.compact
      end

      def edit_meta_context_integer(key)
        value = params[key].presence
        parsed = Integer(value, exception: false)
        parsed if parsed&.positive?
      end

      def edit_meta_capability_context(issue, capability_issue)
        {
          task_id: issue.id,
          project_id: capability_issue.project_id,
          tracker_id: capability_issue.tracker_id,
          status_id: capability_issue.status_id
        }
      end

      def render_edit_meta_not_found
        render json: mutation_failure_response(
          error: canvas_gantt_l(:error_canvas_gantt_task_not_found),
          kind: 'not_found',
          resource_role: 'target',
          resource_type: 'task',
          resource_id: params[:id]
        ), status: :not_found
      end

      def stale_draft_evaluation(issue, intent)
        raw_intent = intent.to_h.symbolize_keys
        violation = {
          field: 'lock_version',
          code: 'stale_revision',
          message: 'The issue was updated by another request.'
        }
        RedmineCanvasGantt::IssueDraftEvaluator::Result.new(
          issue: issue,
          base_revision: issue.lock_version.to_i,
          user_intent: raw_intent.slice(*RedmineCanvasGantt::IssueDraftEvaluator::INTENT_FIELDS),
          policy_intent: {},
          materialized: {},
          normalizations: [],
          violations: [violation]
        )
      end
    end
  end
end
