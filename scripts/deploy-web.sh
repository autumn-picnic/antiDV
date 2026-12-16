#!/usr/bin/env bash
set -euo pipefail

group=xiaoan-pilot-rg
apps=(xiaoan-web-session xiaoan-web)
show_app() {
  az containerapp show -g "$group" -n "$1" -o json
}

if [[ $1 == preflight ]]; then
  for app in "${apps[@]}"; do
    echo "Checking $app"
    show_app "$app" | jq -e --arg app "$app" '
      .properties.configuration.ingress as $ingress |
      .properties.template.containers as $containers |
      $containers[0].env as $env |
      .location == "Japan East" and
      $ingress.external == true and
      $ingress.targetPort == 3000 and
      ($containers | length == 1) and $containers[0].name == "web" and
      any($ingress.customDomains[]?; .name == "xiaoan.app") and
      any($env[]; .name == "FRONTEND_ORIGIN" and .value == "https://xiaoan.app") and
      any($env[]; .name == "CHATFLOW_DATABASE_URL" and .secretRef == "feedback-database-url") and
      any($env[]; .name == "CLERK_SECRET_KEY" and .secretRef == "clerk-secret-key") and
      any($env[]; .name == "BACKEND_API_URL" and
        (if $app == "xiaoan-web" then .value == "http://xiaoan-api"
         else .value == "http://xiaoan-api-session" or .value == "http://xiaoan-api-session-rollback" end))
    ' >/dev/null
  done
  exit 0
fi

[[ $1 == deploy ]]
origins=()
for app in "${apps[@]}"; do
  # Keep each app's backend and identity. Only session needs the existing env bindings.
  args=()
  if [[ $app == xiaoan-web-session ]]; then
    args=(--set-env-vars FEEDBACK_CONTEXT_SECRET=secretref:feedback-context-secret
      XIAOAN_ACCOUNT_CLEANUP_SECRET=secretref:account-cleanup
      AZURE_SPEECH_KEY=secretref:azure-speech-key AZURE_SPEECH_REGION=japaneast)
  fi
  az containerapp update -g "$group" -n "$app" --container-name web \
    --image "$IMAGE" "${args[@]}" --output none
  for attempt in {1..24}; do
    state=$(show_app "$app")
    revision=$(jq -r '.properties.latestRevisionName' <<<"$state")
    if jq -e --arg image "$IMAGE" '
        .properties | .latestRevisionName == .latestReadyRevisionName and
        (.template.containers | length == 1) and .template.containers[0].image == $image and
        any(.template.containers[0].env[]; .name == "FEEDBACK_CONTEXT_SECRET" and .secretRef == "feedback-context-secret")
      ' <<<"$state" >/dev/null &&
      az containerapp revision show -g "$group" -n "$app" --revision "$revision" -o json |
        jq -e --arg image "$IMAGE" '.properties | .active and .healthState == "Healthy" and
          .trafficWeight == 100 and .template.containers[0].image == $image' >/dev/null; then
      echo "Healthy revision: $revision (100%)"
      origins+=("https://$(jq -er '.properties.configuration.ingress.fqdn' <<<"$state")")
      break
    fi
    if (( attempt == 24 )); then echo "$app failed to reach 100% on $IMAGE" >&2; exit 1; fi
    sleep 5
  done
done

for attempt in {1..12}; do
  if python3 scripts/verify-home-css.py "$RUNNER_TEMP/css.sha256" "${origins[@]}" https://xiaoan.app; then
    break
  fi
  if (( attempt == 12 )); then echo 'Homepage CSS did not converge to the release image' >&2; exit 1; fi
  sleep 5
done
