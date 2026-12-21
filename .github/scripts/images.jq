# Operate only on the expected containers. Keep commands, secret references,
# probes, mounts and unrelated environment variables from the live template.
def release_images($workload; $env_key):
  (if $workload == "api" then ["api","web"] else [$workload] end) as $names |
  if (map(.name) | sort) != $names then error("Unexpected containers for " + $workload) else . end |
  map(
    (if .name == "web" then "web" else "backend" end) as $repo |
    ($target.registry + "/" + $repo + "@") as $prefix |
    if (.image | startswith($prefix) | not) then error("Unexpected image repository") else . end |
    .image = $prefix + (if $repo == "web" then env.WEB_DIGEST else env.BACKEND_DIGEST end) |
    if .name == "api" then
      (if $target.felix_idp_issuer != null then
         {FELIX_IDP_ISSUER: $target.felix_idp_issuer, FELIX_IDP_CLIENT_ID: env.FELIX_IDP_CLIENT_ID}
       else {} end) as $public |
      ({APP_ORIGIN: $target.origin} + $public) as $settings |
      if ([.[$env_key][]? | select(.name == "APP_ORIGIN" or .name == "FELIX_IDP_ISSUER" or .name == "FELIX_IDP_CLIENT_ID") | .name] | sort) != ($settings | keys)
      then error("Update API authentication settings in the infrastructure first") else . end |
      .[$env_key] |= map(if $settings[.name] then .value = $settings[.name] else . end)
    else . end
  );
