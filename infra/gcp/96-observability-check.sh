#!/usr/bin/env bash
# T-054: the read-only checks of the alert setup, on the live project:
#   - the addresses of the enabled channel slots (must equal the list of active Admins; prints
#     addresses, so run it where the output is not kept);
#   - the names of the tahub alert policies;
#   - TC-136: no policy with a tahub-admin-* channel uses db_quota_suspended or db_unavailable.
# The slots are found by display name, as tahub-ops finds them. Changes nothing.
# shellcheck source=../lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/../lib.sh"
init "$@"
require PROJECT_ID
need_tools gcloud curl jq

listing="$WORK_DIR/channels.json"
list_channels "$listing"
slots='[.notificationChannels[]? | select(.displayName | test("^tahub-admin-(0[1-9]|10)$"))]'
note "enabled Admin channels:"
jq -r "$slots"' | sort_by(.displayName) | .[] | select(.enabled) | .labels.email_address' "$listing"

policies="$WORK_DIR/policies.json"
lookup '[]' gc monitoring policies list --format json >"$policies"
note "tahub alert policies:"
jq -r '.[] | .displayName | select(startswith("tahub-"))' "$policies"
check_outage_policies "$policies" "$(jq -c "$slots | map(.name)" "$listing")"
note "TC-136: no policy sends an outage metric to an Admin channel"
