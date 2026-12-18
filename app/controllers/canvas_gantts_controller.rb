require 'set'

class CanvasGanttsController < ApplicationController
  BUSINESS_CALENDAR_REVISION_HEADER = 'HTTP_X_REDMINE_CANVAS_GANTT_CALENDAR_REVISION'.freeze

  CANVAS_GANTT_UI_SETTINGS = {
    'inline_edit_subject' => '1',
    'inline_edit_assigned_to' => '1',
    'inline_edit_status' => '1',
    'inline_edit_done_ratio' => '1',
    'inline_edit_due_date' => '1',
    'inline_edit_custom_fields' => '1',
    'row_height' => '36'
  }.freeze

  require_dependency Rails.root.join('plugins', 'redmine_canvas_gantt', 'lib', 'redmine_canvas_gantt', 'i18n_labels').to_s

  I18N_LABELS = RedmineCanvasGantt::I18nLabels::I18N_LABELS

  ISSUE_INCLUDES = [
    :relations_to, :relations_from, :status, :tracker, :assigned_to, :priority,
    :author, :category, :project, :fixed_version, { custom_values: :custom_field }
  ].freeze
  DATA_ISSUE_INCLUDES = (ISSUE_INCLUDES - %i[relations_to relations_from]).freeze
  EDITABLE_FIELDS = %i[
    subject assigned_to_id status_id done_ratio due_date start_date priority_id
    category_id estimated_hours project_id tracker_id fixed_version_id custom_field_values
  ].freeze
  TASK_PERMITTED_ATTRIBUTES = %i[
    start_date due_date lock_version subject assigned_to_id status_id done_ratio priority_id
    category_id estimated_hours project_id tracker_id fixed_version_id parent_issue_id
  ].freeze
  CUSTOM_FIELD_FORMATS = %w[string int float list bool date text].freeze
  EDITABLE_RELATION_TYPES = %w[precedes follows blocks blocked relates].freeze
  DELAY_RELATION_TYPES = %w[precedes follows].freeze

  menu_item :canvas_gantt
  require_dependency Rails.root.join('plugins', 'redmine_canvas_gantt', 'lib', 'redmine_canvas_gantt', 'vite_asset_helper').to_s
  require_dependency Rails.root.join('plugins', 'redmine_canvas_gantt', 'lib', 'redmine_canvas_gantt', 'custom_field_serializer').to_s
  require_dependency Rails.root.join('plugins', 'redmine_canvas_gantt', 'lib', 'redmine_canvas_gantt', 'custom_field_extractor').to_s
  require_dependency Rails.root.join('plugins', 'redmine_canvas_gantt', 'lib', 'redmine_canvas_gantt', 'data_payload_builder').to_s
  require_dependency Rails.root.join('plugins', 'redmine_canvas_gantt', 'lib', 'redmine_canvas_gantt', 'data_payload_budget').to_s
  require_dependency Rails.root.join('plugins', 'redmine_canvas_gantt', 'lib', 'redmine_canvas_gantt', 'constraint_graph').to_s
  require_dependency Rails.root.join('plugins', 'redmine_canvas_gantt', 'lib', 'redmine_canvas_gantt', 'relation_params_normalizer').to_s
  require_dependency Rails.root.join('plugins', 'redmine_canvas_gantt', 'lib', 'redmine_canvas_gantt', 'edit_meta_payload_builder').to_s
  require_dependency Rails.root.join('plugins', 'redmine_canvas_gantt', 'lib', 'redmine_canvas_gantt', 'issue_draft_evaluator').to_s
  require_dependency Rails.root.join('plugins', 'redmine_canvas_gantt', 'lib', 'redmine_canvas_gantt', 'relation_change_validator').to_s
  require_dependency Rails.root.join('plugins', 'redmine_canvas_gantt', 'lib', 'redmine_canvas_gantt', 'bulk_subtask_creator').to_s
  require_dependency Rails.root.join('plugins', 'redmine_canvas_gantt', 'lib', 'redmine_canvas_gantt', 'parent_issue_resolver').to_s
  require_dependency Rails.root.join('plugins', 'redmine_canvas_gantt', 'lib', 'redmine_canvas_gantt', 'issue_selector').to_s
  require_dependency Rails.root.join('plugins', 'redmine_canvas_gantt', 'lib', 'redmine_canvas_gantt', 'project_scope_policy').to_s
  require_dependency Rails.root.join('plugins', 'redmine_canvas_gantt', 'lib', 'redmine_canvas_gantt', 'query_state_resolver').to_s
  require_dependency Rails.root.join('plugins', 'redmine_canvas_gantt', 'lib', 'redmine_canvas_gantt', 'view_scope_resolver').to_s
  require_dependency Rails.root.join('plugins', 'redmine_canvas_gantt', 'lib', 'redmine_canvas_gantt', 'baseline_task_state').to_s
  require_dependency Rails.root.join('plugins', 'redmine_canvas_gantt', 'lib', 'redmine_canvas_gantt', 'baseline_snapshot').to_s
  require_dependency Rails.root.join('plugins', 'redmine_canvas_gantt', 'lib', 'redmine_canvas_gantt', 'baseline_repository').to_s

  require_dependency Rails.root.join('plugins', 'redmine_canvas_gantt', 'lib', 'redmine_canvas_gantt', 'actual_workload_builder').to_s
  require_dependency Rails.root.join('plugins', 'redmine_canvas_gantt', 'lib', 'redmine_canvas_gantt', 'mutation_authorization_policy').to_s
  require_dependency Rails.root.join('plugins', 'redmine_canvas_gantt', 'lib', 'redmine_canvas_gantt', 'issue_mutation_service').to_s
  require_dependency Rails.root.join('plugins', 'redmine_canvas_gantt', 'lib', 'redmine_canvas_gantt', 'controller', 'relations').to_s
  require_dependency Rails.root.join('plugins', 'redmine_canvas_gantt', 'lib', 'redmine_canvas_gantt', 'controller', 'baselines').to_s
  require_dependency Rails.root.join('plugins', 'redmine_canvas_gantt', 'lib', 'redmine_canvas_gantt', 'controller', 'business_calendar').to_s
  require_dependency Rails.root.join('plugins', 'redmine_canvas_gantt', 'lib', 'redmine_canvas_gantt', 'controller', 'filter_options').to_s
  require_dependency Rails.root.join('plugins', 'redmine_canvas_gantt', 'lib', 'redmine_canvas_gantt', 'controller', 'edit_meta').to_s
  require_dependency Rails.root.join('plugins', 'redmine_canvas_gantt', 'lib', 'redmine_canvas_gantt', 'controller', 'task_mutations').to_s

  include RedmineCanvasGantt::Controller::Relations
  include RedmineCanvasGantt::Controller::Baselines
  include RedmineCanvasGantt::Controller::BusinessCalendar
  include RedmineCanvasGantt::Controller::FilterOptions
  include RedmineCanvasGantt::Controller::EditMeta
  include RedmineCanvasGantt::Controller::TaskMutations

  helper RedmineCanvasGantt::ViteAssetHelper
  accept_api_auth :actual_workload, :data, :queries, :edit_meta, :edit_meta_preview, :update, :destroy_task, :bulk_create_subtasks, :create_relation, :update_relation, :destroy_relation, :save_baseline, :delete_baseline

  before_action :resolve_canvas_project
  before_action :set_permissions
  # Every Canvas Gantt endpoint, including JSON mutation endpoints, is part of
  # the feature gated by this permission. Individual Issue operations perform
  # their own standard Redmine authorization below.
  before_action :ensure_view_permission
  before_action :validate_project_scope_params
  before_action :ensure_business_calendar_revision,
                if: :business_calendar_revision_required?
  skip_forgery_protection only: [:asset]
  skip_before_action :resolve_canvas_project, :set_permissions, :ensure_view_permission, only: [:asset]

  # GET /plugin_assets/redmine_canvas_gantt/build/*asset_path
  # Fallback asset delivery when public/plugin_assets static serving is disabled.
  def asset
    file_path = safe_build_asset_path(params[:asset_path].to_s)
    return head :not_found unless file_path

    send_file file_path, type: Rack::Mime.mime_type(File.extname(file_path), 'application/octet-stream'), disposition: 'inline'
  end

  # GET /projects/:project_id/canvas_gantt
  def index
    @language = (User.current.language.presence || Setting.default_language).to_s
    I18n.with_locale(@language) do
      @i18n = I18N_LABELS.transform_values { |label_key| canvas_gantt_l(label_key, default: label_key) }
      @date_format = Setting.date_format.presence || canvas_gantt_l(:general_format_date)
      @year_month_format = canvas_gantt_l(:year_month_format)
    end
    @settings = plugin_settings
    @non_working_week_days = normalized_non_working_week_days
  end

  # GET /projects/:project_id/canvas_gantt/data.json
  def data
    begin
      project_ids = descendant_project_ids
      resolved_query = query_state_resolver.resolve(project_ids: project_ids)
      effective_project_ids = resolved_query.fetch(:effective_project_ids)
      baseline_load = baseline_repository.load(project_id: @project.id)
      member_projects_only = resolved_query[:initial_state].fetch(:member_projects_only, false)
      business_calendar = business_calendar_payload(effective_project_ids)

      relations = data_relations(resolved_query[:issues])
      payload = data_payload_builder.build(
        project: @project,
        permissions: @permissions,
        project_ids: effective_project_ids,
        issues: resolved_query[:issues],
        spent_hours_by_issue_id: resolved_query[:spent_hours_by_issue_id],
        relations: relations,
        filter_option_projects: bounded_data_collection(
          filter_option_projects(project_ids, member_projects_only: member_projects_only),
          resource: 'projects'
        ),
        filter_option_assignees: bounded_data_collection(
          filter_option_assignees(effective_project_ids),
          resource: 'assignees'
        ),
        filter_option_trackers: bounded_data_collection(
          filter_option_trackers(effective_project_ids),
          resource: 'trackers'
        ),
        initial_state: resolved_query[:initial_state],
        query_context: resolved_query[:query_context],
        warnings: resolved_query[:warnings] + baseline_load.warnings,
        baseline: visible_baseline_snapshot(baseline_load.snapshot, project_ids),
        business_calendar: business_calendar
      )
      payload[:project_scope] = resolved_query.fetch(:project_scope)
      render body: data_payload_budget.encode_json(payload), content_type: 'application/json'
    rescue ActionController::ParameterMissing, ArgumentError => e
      render json: { error: e.is_a?(ActionController::ParameterMissing) ? canvas_gantt_l(:error_canvas_gantt_invalid_parameters) : e.message }, status: :unprocessable_entity
    rescue RedmineCanvasGantt::DataPayloadBudget::Exceeded => e
      render_data_payload_limit(e)
    rescue => e
      render_internal_error(e)
    end
  end

  MAX_ACTUAL_WORKLOAD_RANGE_DAYS = 730

  # GET /projects/:project_id/canvas_gantt/actual_workload.json
  def actual_workload
    unless [params.require(:from), params.require(:to)].all? { |value| value.to_s.match?(/\A\d{4}-\d{2}-\d{2}\z/) }
      raise ArgumentError, canvas_gantt_l(:error_canvas_gantt_workload_date_format)
    end
    begin
      from = Date.iso8601(params.require(:from).to_s)
      to = Date.iso8601(params.require(:to).to_s)
    rescue Date::Error
      raise ArgumentError, canvas_gantt_l(:error_canvas_gantt_workload_date_format)
    end
    raise ArgumentError, canvas_gantt_l(:error_canvas_gantt_workload_date_range) if from > to || (to - from + 1) > MAX_ACTUAL_WORKLOAD_RANGE_DAYS

    resolved = query_state_resolver.resolve(project_ids: descendant_project_ids, scope_only: true)
    # Parent Canvas access is checked by ensure_view_permission. Child issues
    # follow the same Issue.visible scope used by the data endpoint.
    scope = resolved[:issues]
    scope = scope.joins(:status).where(issue_statuses: { is_closed: false }) unless params[:include_closed] == '1'
    scope = scope.where('issues.rgt = issues.lft + 1') if params[:leaf_only] == '1'
    entries = RedmineCanvasGantt::ActualWorkloadBuilder.build(
      issue_scope: scope, current_user: User.current, from: from, to: to, budget: data_payload_budget
    )
    render body: data_payload_budget.encode_json({ entries: entries }), content_type: 'application/json'
  rescue ArgumentError, ActionController::ParameterMissing => e
    render json: { error: e.is_a?(ActionController::ParameterMissing) ? canvas_gantt_l(:error_canvas_gantt_invalid_parameters) : e.message }, status: :unprocessable_entity
  rescue RedmineCanvasGantt::DataPayloadBudget::Exceeded => e
    render_data_payload_limit(e)
  end

  # GET /projects/:project_id/canvas_gantt/queries.json
  def queries
    queries = IssueQuery.visible(User.current, project: @project).order(:name).to_a

    render json: {
      queries: queries.map do |query|
        {
          id: query.id,
          name: query.name,
          is_public: saved_query_public?(query),
          project_id: query.project_id
        }
      end
    }
  rescue => e
    render_internal_error(e)
  end

  private

  # Redmine deliberately ignores its session for JSON/XML API requests. Canvas
  # Gantt is a same-origin browser UI, so its JSON requests must retain the
  # authenticated page session unless the caller supplied explicit API auth.
  def api_request?
    return false if canvas_gantt_session_json_request?

    super
  end

  def canvas_gantt_session_json_request?
    params[:format].to_s == 'json' &&
      session[:user_id].present? &&
      params[:key].blank? &&
      request.headers['X-Redmine-API-Key'].blank? &&
      request.authorization.blank?
  end

  def canvas_gantt_l(key, **options)
    l(:"canvas_gantt.#{key}", **options)
  end

  def safe_build_asset_path(relative_path)
    return nil if relative_path.blank? || relative_path.include?('..') || relative_path.start_with?('/')

    build_root = Rails.root.join('plugins', 'redmine_canvas_gantt', 'assets', 'build').to_s
    return nil unless File.directory?(build_root)

    expanded_path = File.expand_path(relative_path, build_root)
    return nil unless expanded_path.start_with?("#{build_root}/") && File.file?(expanded_path)

    real_build_root = File.realpath(build_root)
    real_file_path = File.realpath(expanded_path)
    return nil unless real_file_path.start_with?("#{real_build_root}/")

    real_file_path
  rescue Errno::ENOENT, Errno::EACCES, Errno::ENOTDIR
    nil
  end

  def ensure_view_permission
    return if @permissions[:viewable]

    respond_to do |format|
      format.json { render json: { error: canvas_gantt_l(:error_canvas_gantt_permission_denied) }, status: :forbidden }
      format.any { deny_access }
    end
    false
  end

  def validate_project_scope_params
    RedmineCanvasGantt::ProjectScopePolicy.validate_project_selection!(params)
  rescue ArgumentError => e
    render json: { error: e.message }, status: :unprocessable_entity
  end

  def resolve_canvas_project
    if request.path_parameters[:project_id].present?
      find_project_by_project_id
      return
    end

    project_id = params[:canvas_project_id]
    if project_id.present?
      @project = Project.visible.find(project_id)
      return
    end

    render json: { error: canvas_gantt_l(:error_canvas_gantt_permission_denied) }, status: :forbidden
  rescue ActiveRecord::RecordNotFound
    render_404
  end

  def set_permissions
    policy = mutation_authorization_policy
    @permissions ||= {
      editable: policy.can_edit_project?(@project),
      viewable: policy.can_view_project?(@project),
      baseline_editable: policy.can_manage_baseline?(@project)
    }
  end

  def plugin_settings
    CANVAS_GANTT_UI_SETTINGS
  end

  def descendant_project_ids
    @descendant_project_ids ||= @project.self_and_descendants.pluck(:id)
  end

  def issue_scope(project_ids)
    scope = Issue.visible.where(project_id: project_ids).includes(*ISSUE_INCLUDES)
    scope = scope.where(status_id: params[:status_ids]) if params[:status_ids].present?
    scope
  end

  def query_state_resolver
    @query_state_resolver ||= RedmineCanvasGantt::QueryStateResolver.new(
      project: @project,
      params: params,
      current_user: User.current,
      issue_scope: Issue.visible,
      issue_includes: DATA_ISSUE_INCLUDES,
      data_payload_budget: data_payload_budget
    )
  end

  def project_scope_policy
    @project_scope_policy ||= RedmineCanvasGantt::ProjectScopePolicy.new(
      project: @project,
      current_user: User.current
    )
  end

  def render_internal_error(error)
    request_id = request.request_id
    Rails.logger.error("[Canvas Gantt][#{request_id}] #{error.class}: #{error.message}\n#{Array(error.backtrace).join("\n")}")
    render json: { error: canvas_gantt_l(:label_internal_error_with_request_id, message: canvas_gantt_l(:label_unknown_error), request_id: request_id) }, status: :internal_server_error
  end

  # Mutation responses retain the legacy top-level fields while exposing the
  # lifecycle metadata needed by newer clients. All fields are additive so
  # existing Redmine integrations can continue to ignore them.
  def mutation_response(status:, completeness:, entity: nil, revision: nil, invalidated_entity_ids: [], deleted_entity_ids: [], failure: nil)
    {
      status: status,
      completeness: completeness,
      **(entity ? { entity: entity } : {}),
      **(revision ? { revision: revision } : {}),
      invalidated_entity_ids: Array(invalidated_entity_ids).compact.map(&:to_i).uniq,
      **(deleted_entity_ids.empty? ? {} : { deleted_entity_ids: Array(deleted_entity_ids).compact.map(&:to_i).uniq }),
      **(failure ? { failure: failure } : {})
    }
  end

  def mutation_failure_response(error:, kind:, resource_role:, resource_type:, resource_id: nil, remote_availability: nil)
    mutation_response(
      status: kind,
      completeness: 'partial',
      failure: {
        kind: kind,
        resource_role: resource_role,
        resource_type: resource_type,
        **(resource_id ? { resource_id: resource_id } : {}),
        **(remote_availability ? { remote_availability: remote_availability } : {})
      }
    ).merge(error: error)
  end

  def saved_query_public?(query)
    return query.is_public? if query.respond_to?(:is_public?)

    query.visibility.to_i == 2
  end

  def ensure_issue_in_scope(issue, resource_role: 'scope', resource_type: 'task')
    return true if mutation_scope_issue?(issue)

    render json: mutation_failure_response(
      error: canvas_gantt_l(:error_canvas_gantt_issue_not_found_in_project),
      kind: 'not_found',
      resource_role: resource_role,
      resource_type: resource_type,
      resource_id: resource_role == 'target' ? issue&.id : nil
    ), status: :not_found
    false
  end

  def ensure_issue_editable(issue)
    return true if issue_editable?(issue)

    render json: { error: canvas_gantt_l(:error_canvas_gantt_permission_denied) }, status: :forbidden
    false
  end

  def ensure_issue_deletable(issue)
    return true if mutation_authorization_policy.can_delete_issue?(issue)

    render json: { error: canvas_gantt_l(:error_canvas_gantt_permission_denied) }, status: :forbidden
    false
  end

  def issue_editable?(issue)
    mutation_authorization_policy.can_edit_issue?(issue)
  end

  def mutation_scope_issue?(issue)
    return false unless issue

    scope_project_ids = current_view_scope[:scope_project_ids]
    return false if scope_project_ids.blank?

    # The endpoint already loaded the record through Issue.visible.  Scope
    # authorization therefore only needs the operation project boundary; a
    # second visible query would both waste a query and make the policy depend
    # on the current filtered collection.
    scope_project_ids.include?(issue.project_id)
  end

  def custom_field_serializer
    @custom_field_serializer ||= RedmineCanvasGantt::CustomFieldSerializer.new(current_user: User.current)
  end

  def custom_field_extractor
    @custom_field_extractor ||= RedmineCanvasGantt::CustomFieldExtractor.new(
      serializer: custom_field_serializer,
      supported_formats: CUSTOM_FIELD_FORMATS
    )
  end

  def data_payload_builder
    @data_payload_builder ||= RedmineCanvasGantt::DataPayloadBuilder.new(
      custom_field_extractor: custom_field_extractor,
      current_user: User.current,
      data_payload_budget: data_payload_budget,
      authorization_policy: mutation_authorization_policy
    )
  end

  def data_payload_budget
    @data_payload_budget ||= RedmineCanvasGantt::DataPayloadBudget.new
  end

  def data_relations(issues)
    issue_ids = issues.map(&:id)
    return [] if issue_ids.empty?

    scope = IssueRelation.where(issue_from_id: issue_ids, issue_to_id: issue_ids).order(:id)
    data_payload_budget.load_records(
      scope,
      resource: 'relations',
      limit: data_payload_budget.relation_limit
    )
  end

  def bounded_data_collection(records, resource:)
    data_payload_budget.ensure_count!(
      records,
      resource: resource,
      limit: data_payload_budget.collection_limit
    )
  end

  def render_data_payload_limit(error)
    render json: {
      error: canvas_gantt_l(:error_canvas_gantt_data_scope_too_large),
      code: 'canvas_gantt_payload_limit',
      resource: error.resource,
      limit: error.limit
    }, status: 413
  end

  def mutation_authorization_policy
    @mutation_authorization_policy ||= RedmineCanvasGantt::MutationAuthorizationPolicy.new(
      current_user: User.current
    )
  end

  def build_relations(issues)
    data_payload_builder.build_relations(issues)
  end

  def current_view_scope
    @current_view_scope ||= RedmineCanvasGantt::ViewScopeResolver.new(
      project: @project,
      params: params,
      current_user: User.current,
      issue_includes: ISSUE_INCLUDES
    ).then { |resolver| { scope_project_ids: resolver.project_scope_ids } }
  end

  def current_view_issue_ids
    Set.new(Array(current_view_scope[:issue_ids]))
  end

  def ensure_issue_in_operation_scope(issue, resource_role: 'scope', resource_type: 'task')
    operation_issue_ids = requested_operation_issue_ids
    return true if operation_issue_ids.blank?

    authorized_operation_issue_ids = Issue.visible
      .where(project_id: current_view_scope[:scope_project_ids], id: operation_issue_ids.to_a)
      .pluck(:id)
      .to_set
    return true if authorized_operation_issue_ids.include?(issue.id)

    render json: mutation_failure_response(
      error: canvas_gantt_l(:error_canvas_gantt_issue_not_found_in_project),
      kind: 'not_found',
      resource_role: resource_role,
      resource_type: resource_type,
      resource_id: resource_role == 'target' ? issue&.id : nil
    ), status: :not_found
    false
  end

  def requested_operation_issue_ids
    Array(params[:operation_issue_ids])
      .flat_map { |value| value.to_s.split(/[|,]/) }
      .filter_map { |value| Integer(value, exception: false) }
      .select(&:positive?)
      .to_set
  end

end
