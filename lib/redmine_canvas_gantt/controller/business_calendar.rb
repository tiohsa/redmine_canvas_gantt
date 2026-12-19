require 'set'

module RedmineCanvasGantt
  module Controller
    module BusinessCalendar
      private

      def relation_non_working_week_days
        normalized_non_working_week_days.to_set
      end

      def normalized_non_working_week_days
        normalized = Array(Setting.non_working_week_days).filter_map do |day|
          parsed = Integer(day, exception: false)
          next nil unless parsed&.between?(1, 7)

          parsed % 7
        end.uniq.sort

        normalized.size >= 7 ? [] : normalized
      end

      def business_calendar_resolver
        @business_calendar_resolver ||= RedmineCanvasGantt::ProjectCalendarResolver.new(
          fallback_non_working_week_days: Setting.non_working_week_days
        )
      end

      def business_calendar_payload(project_ids)
        payload = business_calendar_resolver.payload(projects: business_calendar_projects(project_ids))
        status = payload[:validationStatus]
        message_key = status == 'stale' ? :label_canvas_gantt_business_calendar_stale : :label_canvas_gantt_business_calendar_invalid
        summary = status == 'valid' ? nil : canvas_gantt_l(message_key)
        payload = payload.merge(validationMessage: summary)
        if User.current.admin?
          reason_key = {
            'INVALID_CSV' => :label_canvas_gantt_calendar_invalid_csv,
            'INVALID_DATE' => :label_canvas_gantt_calendar_invalid_date,
            'DUPLICATE_DATE' => :label_canvas_gantt_calendar_duplicate_date,
            'EMPTY_CSV' => :label_canvas_gantt_calendar_empty_csv,
            'YAML_SYNTAX' => :label_canvas_gantt_calendar_yaml_syntax,
            'UNKNOWN_CALENDAR_ID' => :label_canvas_gantt_calendar_unknown_id
          }.fetch(payload.dig(:diagnostic, :code), :label_canvas_gantt_calendar_invalid_configuration)
          diagnostic = payload[:diagnostic]
          payload = payload.merge(diagnostic: diagnostic.merge(cause: diagnostic[:message], message: canvas_gantt_l(reason_key))) if diagnostic
          return payload
        end

        payload.except(:diagnostic)
      end

      def ensure_business_calendar_revision
        expected_revision = request.headers[CanvasGanttsController::BUSINESS_CALENDAR_REVISION_HEADER].presence
        return if expected_revision.nil?

        actual_revision = business_calendar_resolver.revision.to_s
        return if expected_revision == actual_revision

        render json: mutation_failure_response(
          error: canvas_gantt_l(:error_canvas_gantt_business_calendar_changed),
          kind: 'conflict',
          resource_role: 'scope',
          resource_type: 'business_calendar',
          resource_id: actual_revision,
          remote_availability: 'needs_refresh'
        ).merge(
          conflict: {
            expected_calendar_revision: expected_revision,
            actual_calendar_revision: actual_revision
          }
        ), status: :conflict
      end

      def business_calendar_projects(project_ids)
        data_payload_budget.load_records(
          Project.visible.where(id: project_ids),
          resource: 'business_calendar_projects',
          limit: data_payload_budget.collection_limit
        )
      end

      def business_calendar_revision_required?
        case action_name.to_sym
        when :schedule_mutation
          true
        when :edit_meta_preview, :update
          calendar_sensitive_task_intent?(params[:task])
        when :create_relation, :update_relation
          CanvasGanttsController::DELAY_RELATION_TYPES.include?(params.dig(:relation, :relation_type).to_s)
        else
          false
        end
      end

      def calendar_sensitive_task_intent?(intent)
        return false unless intent.respond_to?(:key?)

        intent.key?(:start_date) || intent.key?('start_date') ||
          intent.key?(:due_date) || intent.key?('due_date')
      end
    end
  end
end
