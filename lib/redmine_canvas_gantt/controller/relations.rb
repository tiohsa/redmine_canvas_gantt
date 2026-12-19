module RedmineCanvasGantt
  module Controller
    module Relations
      # POST /projects/:project_id/canvas_gantt/relations.json
      def create_relation
        issue_from = Issue.visible.find(relation_params[:issue_from_id])
        issue_to = Issue.visible.find(relation_params[:issue_to_id])
        return unless ensure_relation_createable!(issue_from, issue_to)

        relation = IssueRelation.new(
          issue_from: issue_from,
          issue_to: issue_to
        )

        save_relation_change(
          relation: relation,
          issue_from: issue_from,
          issue_to: issue_to,
          relation_id: '__pending__'
        )
      rescue ActiveRecord::RecordNotFound
        render json: mutation_failure_response(
          error: canvas_gantt_l(:error_canvas_gantt_task_not_found),
          kind: 'not_found',
          resource_role: 'relation',
          resource_type: 'relation'
        ), status: :not_found
      rescue RedmineCanvasGantt::DataPayloadBudget::Exceeded => e
        render_data_payload_limit(e)
      rescue => e
        render_internal_error(e)
      end

      # PATCH /projects/:project_id/canvas_gantt/relations/:id.json
      def update_relation
        relation = IssueRelation.find(params[:id])
        relation.with_lock do
          return unless ensure_relation_editable!(relation)
          expected_relation = requested_expected_relation
          return if performed?
          return unless ensure_expected_relation_matches!(relation, expected_relation)
          issue_from, issue_to = @authorized_relation_endpoints

          save_relation_change(
            relation: relation,
            issue_from: issue_from,
            issue_to: issue_to,
            relation_id: relation.id,
            replacing_relation_id: relation.id
          )
        end
      rescue ActiveRecord::RecordNotFound
        render json: mutation_failure_response(
          error: canvas_gantt_l(:error_canvas_gantt_relation_not_found),
          kind: 'not_found',
          resource_role: 'relation',
          resource_type: 'relation'
        ), status: :not_found
      rescue RedmineCanvasGantt::DataPayloadBudget::Exceeded => e
        render_data_payload_limit(e)
      rescue => e
        render_internal_error(e)
      end

      # DELETE /projects/:project_id/canvas_gantt/relations/:id.json
      def destroy_relation
        relation = IssueRelation.find(params[:id])
        relation.with_lock do
          return unless ensure_relation_editable!(relation)
          expected_relation = requested_expected_relation
          return if performed?
          return unless ensure_expected_relation_matches!(relation, expected_relation)
          issue_from, issue_to = @authorized_relation_endpoints

          relation.destroy
          render json: mutation_response(
            status: 'ok',
            completeness: 'partial',
            invalidated_entity_ids: [issue_from.id, issue_to.id],
            deleted_entity_ids: [relation.id]
          )
        end
      rescue ActiveRecord::RecordNotFound
        render json: mutation_failure_response(
          error: canvas_gantt_l(:error_canvas_gantt_relation_not_found),
          kind: 'not_found',
          resource_role: 'relation',
          resource_type: 'relation'
        ), status: :not_found
      rescue => e
        render_internal_error(e)
      end

      private

      def relation_params
        params.require(:relation).permit(:issue_from_id, :issue_to_id, :relation_type, :delay)
      end

      def serialize_relation(relation)
        {
          id: relation.id,
          from: relation.issue_from_id,
          to: relation.issue_to_id,
          type: relation.relation_type,
          delay: relation.delay
        }
      end

      def requested_expected_relation
        raw = params[:expected_relation]
        return nil if raw.nil?

        unless raw.respond_to?(:permit)
          render json: { error: canvas_gantt_l(:error_canvas_gantt_invalid_parameters) }, status: :unprocessable_entity
          return nil
        end

        expected = raw.permit(:from, :to, :type, :delay)
        unless %i[from to type].all? { |key| expected.key?(key) && expected[key].present? }
          render json: { error: canvas_gantt_l(:error_canvas_gantt_invalid_parameters) }, status: :unprocessable_entity
          return nil
        end

        delay = expected[:delay].present? ? Integer(expected[:delay]) : nil
        {
          from: expected[:from].to_s,
          to: expected[:to].to_s,
          type: expected[:type].to_s,
          delay: delay
        }
      rescue ArgumentError, TypeError
        render json: { error: canvas_gantt_l(:error_canvas_gantt_invalid_parameters) }, status: :unprocessable_entity
        nil
      end

      def ensure_expected_relation_matches!(relation, expected)
        return true unless expected

        matches = relation.issue_from_id.to_s == expected[:from] &&
          relation.issue_to_id.to_s == expected[:to] &&
          relation.relation_type.to_s == expected[:type] &&
          relation.delay == expected[:delay]
        return true if matches

        render json: mutation_failure_response(
          error: canvas_gantt_l(:label_relation_change_conflict),
          kind: 'conflict',
          resource_role: 'relation',
          resource_type: 'relation',
          resource_id: relation.id
        ).merge(relation: serialize_relation(relation)), status: :conflict
        false
      end

      def ensure_relation_editable!(relation)
        issue_from, issue_to = visible_relation_endpoints(relation)
        return false unless issue_from && issue_to

        unless mutation_scope_issue?(issue_from) && mutation_scope_issue?(issue_to)
          render json: mutation_failure_response(
            error: canvas_gantt_l(:error_canvas_gantt_relation_not_found_in_project),
            kind: 'not_found',
            resource_role: 'relation',
            resource_type: 'relation'
          ), status: :not_found
          return false
        end

        unless issue_editable?(issue_from) && issue_editable?(issue_to)
          render json: { error: canvas_gantt_l(:error_canvas_gantt_permission_denied) }, status: :forbidden
          return false
        end

        @authorized_relation_endpoints = [issue_from, issue_to]
        true
      end

      def visible_relation_endpoints(relation)
        ids = [relation.issue_from_id, relation.issue_to_id]
        return nil if ids.any?(&:nil?)

        ids.map { |issue_id| Issue.visible.find(issue_id) }
      rescue ActiveRecord::RecordNotFound
        render json: mutation_failure_response(
          error: canvas_gantt_l(:error_canvas_gantt_relation_not_found),
          kind: 'not_found',
          resource_role: 'relation',
          resource_type: 'relation'
        ), status: :not_found
        nil
      end

      def ensure_relation_createable!(issue_from, issue_to)
        return false unless ensure_issue_in_scope(issue_from, resource_role: 'relation', resource_type: 'relation')
        return false unless ensure_issue_in_scope(issue_to, resource_role: 'relation', resource_type: 'relation')
        return false unless ensure_issue_editable(issue_from)
        return false unless ensure_issue_editable(issue_to)

        true
      end

      def ensure_editable_relation_type!(relation_type)
        return true if CanvasGanttsController::EDITABLE_RELATION_TYPES.include?(relation_type)

        render json: { errors: [canvas_gantt_l(:error_canvas_gantt_relation_type_invalid)] }, status: :unprocessable_entity
        false
      end

      def normalized_relation_delay(relation_type)
        relation_params_normalizer.normalize_delay(relation_type)
      end

      def ensure_relation_change_valid!(issue_from:, issue_to:, relation_id:, relation_type:, delay:, replacing_relation_id: nil)
        relation_change_validator.validate!(
          issue_from: issue_from,
          issue_to: issue_to,
          relation_type: relation_type,
          delay: delay,
          existing_relations: relation_change_scope_relations,
          candidate_relation: build_candidate_relation(
            relation_id: relation_id,
            issue_from: issue_from,
            issue_to: issue_to,
            relation_type: relation_type,
            delay: delay
          ),
          replacing_relation_id: replacing_relation_id,
          error_renderer: lambda { |message_key|
            render json: { errors: [canvas_gantt_l(message_key)] }, status: :unprocessable_entity
          }
        )
      end

      def relation_change_scope_relations
        visible_issue_ids = Issue.visible
          .where(project_id: current_view_scope[:scope_project_ids])
          .select(:id)
        relation_limit = data_payload_budget.relation_limit
        rows = IssueRelation
          .where(issue_from_id: visible_issue_ids, issue_to_id: visible_issue_ids, relation_type: %w[precedes follows])
          .order(:id)
          .limit(relation_limit + 1)
          .pluck(:id, :issue_from_id, :issue_to_id, :relation_type, :delay)
        data_payload_budget.ensure_count!(rows, resource: 'relations', limit: relation_limit)
        rows.map do |id, issue_from_id, issue_to_id, relation_type, delay|
          { id: id, from: issue_from_id, to: issue_to_id, type: relation_type, delay: delay }
        end
      end

      def save_relation_change(relation:, issue_from:, issue_to:, relation_id:, replacing_relation_id: nil)
        relation_type = relation_params[:relation_type].to_s
        return unless ensure_editable_relation_type!(relation_type)
        delay = normalized_relation_delay(relation_type)
        return if performed?
        return unless ensure_relation_change_valid!(
          issue_from: issue_from,
          issue_to: issue_to,
          relation_id: relation_id,
          relation_type: relation_type,
          delay: delay,
          replacing_relation_id: replacing_relation_id
        )

        relation.relation_type = relation_type
        relation.delay = delay

        render_relation_save_result(relation)
      end

      def build_candidate_relation(relation_id:, issue_from:, issue_to:, relation_type:, delay:)
        {
          id: relation_id,
          from: issue_from.id,
          to: issue_to.id,
          type: relation_type,
          delay: delay
        }
      end

      def render_relation_save_result(relation)
        saved = RedmineCanvasGantt::ScheduleCalendarContext.with(resolver: business_calendar_resolver) do
          relation.save
        end
        if saved
          render json: mutation_response(
            status: 'ok',
            completeness: 'complete',
            invalidated_entity_ids: [relation.issue_from_id, relation.issue_to_id]
          ).merge(relation: serialize_relation(relation))
        else
          render json: { errors: relation.errors.full_messages }, status: :unprocessable_entity
        end
      end

      def relation_delay_provided?
        relation_payload = params[:relation]
        return false unless relation_payload.respond_to?(:key?)

        relation_payload.key?(:delay) || relation_payload.key?('delay')
      end

      def relation_params_normalizer
        @relation_params_normalizer ||= RedmineCanvasGantt::RelationParamsNormalizer.new(
          delay_relation_types: CanvasGanttsController::DELAY_RELATION_TYPES,
          relation_params: relation_params,
          delay_provided: method(:relation_delay_provided?),
          error_renderer: lambda { |message_key|
            render json: { errors: [canvas_gantt_l(message_key)] }, status: :unprocessable_entity
          }
        )
      end

      def relation_change_validator
        @relation_change_validator ||= RedmineCanvasGantt::RelationChangeValidator.new(
          non_working_week_days: relation_non_working_week_days,
          calendar_service: business_calendar_resolver
        )
      end
    end
  end
end
