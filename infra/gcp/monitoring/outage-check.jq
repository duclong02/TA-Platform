# TC-136: each active Admin gets one outage email, from tahub-ops. So no alert policy that has a
# tahub-admin-* channel may use the outage metrics or their log lines. Input: a list of alert
# policies (rendered or live). Needs --argjson admin '[channel names]'. Output: offending policies.
.[]
| select(
    (tojson | test("db_quota_suspended|db_unavailable"))
    and ((.notificationChannels // []) | any(. as $channel | $admin | index($channel)))
  )
| .displayName // .name
