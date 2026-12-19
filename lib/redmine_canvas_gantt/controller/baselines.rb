module RedmineCanvasGantt
  module Controller
    module Baselines
      # POST /projects/:project_id/canvas_gantt/baseline.json
      def save_baseline
        return unless ensure_baseline_edit_permission

        project_ids = descendant_project_ids
        baseline_scope = baseline_save_scope
        return if performed?

        baseline_issues, warnings = baseline_save_issues(baseline_scope, project_ids)
        baseline_snapshot = baseline_repository.build_snapshot(
          project: @project,
          issues: baseline_issues,
          current_user: User.current,
          scope: baseline_scope
        )
        saved_snapshot = baseline_repository.replace(project_id: @project.id, snapshot: baseline_snapshot)

        render json: mutation_response(status: 'ok', completeness: 'complete').merge(
          baseline: saved_snapshot.to_payload_hash,
          warnings: warnings
        )
      rescue ArgumentError => e
        render json: { error: e.message }, status: :unprocessable_entity
      rescue RedmineCanvasGantt::DataPayloadBudget::Exceeded => e
        render_data_payload_limit(e)
      rescue => e
        render_internal_error(e)
      end

      # DELETE /projects/:project_id/canvas_gantt/baseline.json
      def delete_baseline
        return unless ensure_baseline_edit_permission

        snapshot_id = params[:snapshot_id]
        unless valid_baseline_snapshot_id?(snapshot_id)
          return render json: mutation_failure_response(
            error: canvas_gantt_l(:error_canvas_gantt_baseline_snapshot_id_required),
            kind: 'validation_error',
            resource_role: 'target',
            resource_type: 'baseline'
          ), status: :unprocessable_entity
        end

        deleted_snapshot_id = baseline_repository.delete(
          project_id: @project.id,
          expected_snapshot_id: snapshot_id
        )

        render json: mutation_response(status: 'ok', completeness: 'complete').merge(
          baseline: nil,
          deleted_snapshot_id: deleted_snapshot_id
        )
      rescue RedmineCanvasGantt::BaselineRepository::SnapshotNotFound
        render json: mutation_failure_response(
          error: canvas_gantt_l(:error_canvas_gantt_baseline_not_found),
          kind: 'not_found',
          resource_role: 'target',
          resource_type: 'baseline'
        ), status: :not_found
      rescue RedmineCanvasGantt::BaselineRepository::SnapshotConflict
        render json: mutation_failure_response(
          error: canvas_gantt_l(:error_canvas_gantt_baseline_changed),
          kind: 'conflict',
          resource_role: 'target',
          resource_type: 'baseline',
          remote_availability: 'needs_refresh'
        ), status: :conflict
      rescue => e
        render_internal_error(e)
      end

      private

      def ensure_baseline_edit_permission
        return true if mutation_authorization_policy.can_manage_baseline?(@project)

        render json: { error: canvas_gantt_l(:error_canvas_gantt_permission_denied) }, status: :forbidden
        false
      end

      def valid_baseline_snapshot_id?(snapshot_id)
        snapshot_id.is_a?(String) && snapshot_id.valid_encoding? && snapshot_id.present? && snapshot_id == snapshot_id.strip &&
          snapshot_id.length <= 255 && snapshot_id.match?(/\A[^\u0000-\u001f\u007f]+\z/)
      end

      def baseline_repository
        @baseline_repository ||= RedmineCanvasGantt::BaselineRepository.new
      end

      def baseline_project_issues(project_ids)
        data_payload_budget.load_records(
          Issue.visible.where(project_id: project_ids).select(:id, :start_date, :due_date),
          resource: 'baseline_issues',
          limit: data_payload_budget.issue_limit
        )
      end

      def visible_baseline_snapshot(snapshot, project_ids)
        return nil unless snapshot

        issue_ids = snapshot.task_states.map(&:issue_id)
        visible_issue_ids = if issue_ids.empty?
                              []
                            else
                              Issue.visible.where(project_id: project_ids, id: issue_ids).pluck(:id)
                            end
        snapshot.with_task_states(visible_issue_ids)
      end

      def baseline_save_scope
        raw_scope = params[:scope].to_s
        return 'filtered' if raw_scope.blank?
        return raw_scope if RedmineCanvasGantt::BaselineSnapshot::VALID_SCOPES.include?(raw_scope)

        raise ArgumentError, canvas_gantt_l(:error_canvas_gantt_invalid_scope)
      end

      def baseline_save_issues(scope, project_ids)
        if scope == 'project'
          [baseline_project_issues(project_ids), []]
        else
          resolved_query = baseline_query_state_resolver.resolve(project_ids: project_ids)
          [resolved_query[:issues], resolved_query[:warnings]]
        end
      end

      def baseline_query_state_resolver
        @baseline_query_state_resolver ||= RedmineCanvasGantt::QueryStateResolver.new(
          project: @project,
          params: params,
          current_user: User.current,
          issue_scope: Issue.visible,
          issue_includes: CanvasGanttsController::DATA_ISSUE_INCLUDES,
          data_payload_budget: data_payload_budget,
          allow_cross_root: false
        )
      end
    end
  end
end
