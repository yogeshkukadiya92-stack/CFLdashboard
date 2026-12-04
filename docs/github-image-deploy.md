# GitHub builds, Coolify runs the image

Production image: `ghcr.io/yogeshkukadiya92-stack/cfldashboard:latest`.
Every successful build also publishes the full Git commit SHA as a rollback tag.

GitHub Actions builds the root Dockerfile on an amd64 GitHub-hosted runner, reuses
GitHub's BuildKit layer cache, and pushes to GHCR using the job's GITHUB_TOKEN.
No production database or integration credentials are sent to the build.

Repository configuration:

- Secret `COOLIFY_TOKEN`: Read and Deploy only, scoped to the CFLDashboard GHCR
  Docker Image application. It does not have Write, Delete, Root, or Read
  sensitive data permissions.
- Variable `COOLIFY_RESOURCE_UUID`: `fgbe356bzfatyozn1p4ykfvj`.
- Runtime variables, networking, domains, and health checks are managed in Coolify.

`scripts/deploy-coolify-image.mjs` verifies the target uses the expected Docker
Image repository and latest tag, queues a non-forced deployment, and waits for
Coolify's finished status. Missing configuration and failed deployments fail the
workflow instead of silently skipping deployment. Deployments are serialized and
have bounded timeouts. Build-record artifact uploads are disabled.

The legacy Git application must have automatic push deployment disabled after
cutover. Keep it stopped for rollback until the new deployment has been observed.
Never point its old source webhook at the new resource.

To roll back, select a known full-SHA image tag in the Docker Image application's
General settings and deploy it from Coolify. Restore `latest` before the next
automated release. The workflow intentionally refuses to overwrite a manually
selected rollback tag.

Validate a release in Actions and in Coolify's deployment log: the server should
pull the GHCR image and run it, with no npm installation or Next.js compilation.
Then check `/api/health`, `/sales-login`, and a public registration page on the
production domain. Registry availability is required for future image pulls.
