# One entry of metrics.json -> the LogMetric that `gcloud logging metrics` reads.
# https://docs.cloud.google.com/logging/docs/reference/v2/rest/v2/projects.metrics
# Needs --arg env stg|prod.
def anyof($v):
  if ($v | length) == 1 then ($v[0] | @json) else "(" + ($v | map(@json) | join(" OR ")) + ")" end;
def service:
  "resource.type=\"cloud_run_revision\" AND resource.labels.service_name=~\"^tahub-(api|worker)-\($env)$\"";
def job:
  "resource.type=\"cloud_run_job\" AND resource.labels.job_name=~\"^tahub-(ops|ops-refresh|backup|restore-test)-\($env)$\"";

(if .runtimes == ["service"] then service
 elif .runtimes == ["job"] then job
 else "((\(service)) OR (\(job)))" end) as $resource
| ([$resource, "jsonPayload.msg=" + anyof(.msg)]
   + [(.where // [])[]
      | if .in then "jsonPayload.\(.field)=" + anyof(.in) else "jsonPayload.\(.field)>\(.gt)" end]
   | join(" AND ")) as $filter
| {
    name,
    description,
    filter: $filter,
    metricDescriptor: (
      {metricKind: "DELTA", valueType: (if .value then "DISTRIBUTION" else "INT64" end), unit: (.unit // "1")}
      + if .labels then {labels: [.labels | keys[] | {key: ., valueType: "STRING"}]} else {} end
    )
  }
  + if .labels then {labelExtractors: (.labels | with_entries(.value = "EXTRACT(jsonPayload.\(.value))"))} else {} end
  + if .value then
      {valueExtractor: "EXTRACT(jsonPayload.\(.value))", bucketOptions: {explicitBuckets: {bounds: .bounds}}}
    else {} end
