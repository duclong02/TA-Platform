#!/usr/bin/env bash
# T-054: the log-based metrics, alert policies and dashboard of one environment's project, from the
# definitions in monitoring/. Run after 90-budget.sh, which makes the ten channel slots; tahub-ops
# keeps their addresses, so no policy is ever edited when the Admins change. Safe to re-run.
# The other alerts of the plan are elsewhere: Workers requests (tahub-ops, T-070) and the US$5
# budget (90-budget.sh). The outage mail is tahub-ops reading db_quota_suspended and db_unavailable;
# no policy uses them (TC-136).
# https://docs.cloud.google.com/monitoring/api/ref_v3/rest/v3/projects.alertPolicies
# shellcheck source=../lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/../lib.sh"
init "$@"
require PROJECT_ID
need_tools gcloud curl jq

MON="$(dirname "${BASH_SOURCE[0]}")/monitoring"
# How long to wait for a new log-based metric, 20 times at most (up to 10 minutes).
RETRY_SECONDS=${RETRY_SECONDS:-30}

# 1. Log-based metrics. Cloud Logging refuses to remove a label or change the value type of a
#    metric: such a change needs `gcloud logging metrics delete` first.
for name in $(jq -r '.[].name' "$MON/metrics.json"); do
  config="$WORK_DIR/metric-$name.json"
  jq --arg n "$name" '.[] | select(.name == $n)' "$MON/metrics.json" |
    jq --arg env "$ENV_NAME" -f "$MON/log-metric.jq" >"$config"
  note "metric $name: $(jq -r .filter "$config")"
  verb=create
  if exists gc logging metrics describe "$name"; then verb=update; fi
  run_gc logging metrics "$verb" "$name" --config-from-file "$config"
done

# 2. Alert policies, each with all ten slots (a disabled slot is mailed nothing).
listing="$WORK_DIR/channels.json"
list_channels "$listing"
admin=()
for n in 01 02 03 04 05 06 07 08 09 10; do
  slot="tahub-admin-$n"
  name=$(jq -r --arg s "$slot" '[.notificationChannels[]? | select(.displayName == $s) | .name][0] // ""' "$listing")
  if [[ -z $name ]]; then
    ((DRY_RUN)) || die "no channel $slot: run infra/gcp/90-budget.sh first"
    name="projects/$PROJECT_ID/notificationChannels/<$slot>"
  fi
  admin+=("$name")
done
admin_json=$(jq -nc '$ARGS.positional' --args "${admin[@]}")

policies="$WORK_DIR/policies.json"
jq --arg env "$ENV_NAME" --argjson channels "$admin_json" '
  walk(if type == "string" then gsub("__ENV__"; $env) else . end)
  | map(. + {enabled: true, userLabels: {tahub: "alert"}, notificationChannels: $channels})
' "$MON/alert-policies.json" >"$policies"
check_outage_policies "$policies" "$admin_json"

existing="$WORK_DIR/existing-policies.json"
lookup '[]' gc monitoring policies list --format json >"$existing"

# apply_policy GCLOUD_ARGS...: a metric made a moment ago is not yet known to Monitoring.
apply_policy() {
  local tries=0 errors="$WORK_DIR/policy-errors"
  until run_gc "$@" 2>"$errors"; do
    cat "$errors" >&2
    if ! grep -q 'Cannot find metric' "$errors" || ((++tries >= 20)); then
      die "the alert policy was not saved"
    fi
    note "the metric is not visible to Monitoring yet, again in $RETRY_SECONDS s"
    sleep "$RETRY_SECONDS"
  done
}

for ((i = 0; i < $(jq length "$policies"); i++)); do
  display=$(jq -r ".[$i].displayName" "$policies")
  file="$WORK_DIR/policy-$display.json"
  jq ".[$i]" "$policies" >"$file"
  note "policy $display: $(jq -r '[.conditions[].displayName] | join("; ")' "$file")"
  name=$(jq -r --arg d "$display" '[.[] | select(.displayName == $d) | .name][0] // ""' "$existing")
  if ((DRY_RUN && ${DRY_RUN_EXISTS:-0} == 1)); then name="projects/$PROJECT_ID/alertPolicies/<$display>"; fi
  if [[ -z $name ]]; then
    apply_policy monitoring policies create --policy-from-file "$file"
  else
    apply_policy monitoring policies update "$name" --policy-from-file "$file"
  fi
done

# 3. Dashboard. An update must carry the etag of the version it replaces.
dashboard="$WORK_DIR/dashboard.json"
jq --arg env "$ENV_NAME" 'walk(if type == "string" then gsub("__ENV__"; $env) else . end)' \
  "$MON/dashboard.json" >"$dashboard"
boards="$WORK_DIR/dashboards.json"
lookup '[]' gc monitoring dashboards list --format json >"$boards"
board=$(jq -c --arg d "tahub-$ENV_NAME" '[.[] | select(.displayName == $d)][0] // {}' "$boards")
name=$(jq -r '.name // ""' <<<"$board")
etag=$(jq -r '.etag // ""' <<<"$board")
if ((DRY_RUN && ${DRY_RUN_EXISTS:-0} == 1)); then name="<dashboard>" etag="<etag>"; fi
if [[ -z $name ]]; then
  run_gc monitoring dashboards create --config-from-file "$dashboard"
else
  jq --arg etag "$etag" '.etag = $etag' "$dashboard" >"$dashboard.new"
  mv "$dashboard.new" "$dashboard"
  run_gc monitoring dashboards update "$name" --config-from-file "$dashboard"
fi
note "check the result with infra/gcp/96-observability-check.sh"
