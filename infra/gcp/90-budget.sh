#!/usr/bin/env bash
# T-010: alert channel slots tahub-admin-01..10 and the US$5 monthly budget of the billing account
# with slots 01-05 (Q-048, Q-049, ADR-0012). One budget for both environments: the production run
# owns its channels. Run by the billing account administrator. No runtime
# gets a billing role. Existing slots are left alone: from T-070 on tahub-ops keeps their addresses.
# Channels are made through the Monitoring API, so no gcloud beta component is needed and no
# address is put on a command line:
# https://docs.cloud.google.com/monitoring/api/ref_v3/rest/v3/projects.notificationChannels
# shellcheck source=../lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/../lib.sh"
init "$@"
require PROJECT_ID BILLING_ACCOUNT
need_tools gcloud curl jq

BUDGET=tahub-monthly-usd5
# A person's credentials need a quota project for these two APIs.
QUOTA=(-H "x-goog-user-project: $PROJECT_ID")
CHANNELS_URL="https://monitoring.googleapis.com/v3/projects/$PROJECT_ID/notificationChannels"

listing="$WORK_DIR/channels.json"
printf '{}' >"$listing"
if ((DRY_RUN)); then
  auth_curl - "${QUOTA[@]}" "$CHANNELS_URL?pageSize=1000"
else
  auth_curl - "${QUOTA[@]}" "$CHANNELS_URL?pageSize=1000" >"$listing"
fi

budget_channels=()
for n in 01 02 03 04 05 06 07 08 09 10; do
  slot="tahub-admin-$n"
  name=$(jq -r --arg s "$slot" '[.notificationChannels[]? | select(.displayName == $s) | .name][0] // ""' "$listing")
  if [[ -z $name ]]; then
    key="NOTIFY_EMAIL_$n"
    address=${!key:-}
    enabled=true
    if [[ -z $address ]]; then
      address=unused@example.invalid
      enabled=false
    fi
    note "create channel $slot (enabled=$enabled)"
    if ((DRY_RUN)); then
      auth_curl - "${QUOTA[@]}" -X POST -H 'Content-Type: application/json' \
        --data "@channel-$n.json" "$CHANNELS_URL"
      name="projects/$PROJECT_ID/notificationChannels/<$slot>"
    else
      body="$WORK_DIR/channel.json"
      printf '%s' "$address" >"$WORK_DIR/address"
      jq -n --arg s "$slot" --rawfile a "$WORK_DIR/address" --argjson e "$enabled" \
        '{type: "email", displayName: $s, labels: {email_address: $a}, enabled: $e}' >"$body"
      auth_curl - "${QUOTA[@]}" -X POST -H 'Content-Type: application/json' \
        --data "@$body" "$CHANNELS_URL" >"$WORK_DIR/out"
      name=$(jq -r '.name' "$WORK_DIR/out")
    fi
  fi
  case $n in 01 | 02 | 03 | 04 | 05) budget_channels+=("$name") ;; esac
done

joined=$(
  IFS=,
  printf '%s' "${budget_channels[*]}"
)
existing=$(lookup "" gcloud billing budgets list --billing-account "$BILLING_ACCOUNT" \
  --billing-project "$PROJECT_ID" --filter "displayName=$BUDGET" --format 'value(name)')
if ((DRY_RUN && ${DRY_RUN_EXISTS:-0} == 1)); then existing="<budget>"; fi
if [[ -z $existing ]]; then
  # No project filter: one budget for the shared billing account (both environments).
  run gcloud billing budgets create --billing-account "$BILLING_ACCOUNT" --display-name "$BUDGET" \
    --budget-amount 5USD --threshold-rule percent=1.0 \
    --notifications-rule-monitoring-notification-channels "$joined" \
    --billing-project "$PROJECT_ID" --quiet
else
  # A budget takes at most 5 channels, and both environments share it: once the production run has
  # attached the production Admins' slots, a staging re-run leaves them (T-059). The amount is set
  # either way.
  channels=(--notifications-rule-monitoring-notification-channels "$joined")
  if [[ $ENV_NAME == stg ]]; then
    current=$(lookup "" gcloud billing budgets describe "$existing" --billing-project "$PROJECT_ID" \
      --format 'value(notificationsRule.monitoringNotificationChannels)')
    if tr ';' '\n' <<<"$current" | grep '^projects/' | grep -qv "^projects/$PROJECT_ID/"; then
      note "the budget mails the channels of another project (production): left as they are"
      channels=()
    fi
  fi
  run gcloud billing budgets update "$existing" --billing-account "$BILLING_ACCOUNT" \
    --budget-amount 5USD "${channels[@]}" --billing-project "$PROJECT_ID" --quiet
fi
