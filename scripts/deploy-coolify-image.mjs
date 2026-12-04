// The integration token needs read + deploy on this application only.
// The application must be Docker Image based; this script never requests a build.
const base = "https://panel.thecompletehealth.in/api/v1";
const token = process.env.COOLIFY_TOKEN;
const uuid = process.env.COOLIFY_RESOURCE_UUID;
const image = process.env.IMAGE;

if (!token || !uuid || !image || !/^[a-zA-Z0-9_-]+$/.test(uuid)) {
  throw new Error("Configure COOLIFY_TOKEN secret and COOLIFY_RESOURCE_UUID variable before deploying.");
}

async function request(path, body) {
  const response = await fetch(`${base}${path}`, {
    method: body ? "POST" : "GET",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(60_000),
  });
  // Do not print response bodies: application responses can contain credentials.
  if (!response.ok) throw new Error(`Coolify request failed: HTTP ${response.status}`);
  return response.json();
}

const app = await request(`/applications/${uuid}`);
if (app.build_pack !== "dockerimage" || app.docker_registry_image_name !== image || app.docker_registry_image_tag !== "latest") {
  throw new Error("Coolify must use Docker Image with the configured GHCR repository and latest tag. Refusing a source build.");
}

const result = await request("/deploy", { uuid, force: false });
const deployment = result.deployments?.find((item) => item.resource_uuid === uuid);
if (!deployment?.deployment_uuid) throw new Error("Coolify did not return a deployment ID.");
const deploymentUuid = deployment.deployment_uuid;
console.log(`Deployment queued: ${deploymentUuid}`);

const deadline = Date.now() + 15 * 60_000;
while (Date.now() < deadline) {
  await new Promise((resolve) => setTimeout(resolve, 15_000));
  const state = await request(`/deployments/${encodeURIComponent(deploymentUuid)}`);
  const status = state.status ?? state.deployment?.status;
  if (status === "finished") {
    console.log("Coolify deployment finished successfully.");
    process.exit(0);
  }
  if (["failed", "cancelled", "canceled"].includes(status)) {
    throw new Error(`Coolify deployment ${status}. Check the deployment logs.`);
  }
}
throw new Error("Timed out waiting for Coolify. The queued deployment was not cancelled; inspect its logs.");
