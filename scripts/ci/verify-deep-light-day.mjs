import fs from "node:fs";
import { pathToFileURL } from "node:url";
import { junitTestCases, playwrightExpectedIdentities } from "./merge-deep-e2e-lanes.mjs";

// Light-day scope is deliberately different from the formal six-lane union.
// Its verdict never substitutes for union evidence.
// Existing sanitized artifacts omit attempt IDs. Exact same-run artifact names
// plus attempt 1 avoid treating stale prior-attempt artifacts as fresh evidence.
export function auditLightDay(input) {
  const errors = [];
  const reject = (condition, code) => { if (!condition) errors.push(code); };
  const { head, runId, attempt, taxonomy, transportAudit, integrationAudit } = input;
  reject(/^[0-9a-f]{40}$/.test(head ?? "") && /^\d+$/.test(runId ?? "") &&
    attempt === "1", "INVALID_RUN_OR_RETRY");
  reject(input.transportJob === "success", "TRANSPORT_JOB_NOT_SUCCESS");
  reject(input.integrationJob === "success", "INTEGRATION_JOB_NOT_SUCCESS");
  reject(taxonomy?.schemaVersion === 2 && taxonomy?.status === "available" &&
    taxonomy?.metadata?.headSha === head &&
    taxonomy?.metadata?.lane === "transport-date-check" &&
    taxonomy?.failed === 0 && Array.isArray(taxonomy?.failureKeys) &&
    taxonomy.failureKeys.length === 0, "TRANSPORT_TAXONOMY_INVALID");
  reject(transportAudit?.lane === "transport-date-check" &&
    transportAudit?.head_sha === head && transportAudit?.checkout_sha === head &&
    transportAudit?.setup_failure_step === "none" &&
    transportAudit?.direct_cancellation === false &&
    transportAudit?.deep_tests_outcome === "success", "TRANSPORT_AUDIT_INVALID");
  reject(input.bootstrap && !input.bootstrap.error &&
    Array.isArray(input.bootstrap.pageErrors) && input.bootstrap.pageErrors.length === 0 &&
    Array.isArray(input.bootstrap.requestFailures) && input.bootstrap.requestFailures.length === 0,
    "TRANSPORT_BOOTSTRAP_INVALID");
  reject(integrationAudit?.source_head_sha === head && integrationAudit?.checkout_sha === head &&
    integrationAudit?.test_outcome === "success", "INTEGRATION_AUDIT_INVALID");

  const verify = (label, inventory, junit) => {
    try {
      const expected = playwrightExpectedIdentities(inventory);
      const actual = junitTestCases(junit);
      const expectedSet = new Set(expected);
      const actualSet = new Set(actual.map(x => x.identity));
      reject(expected.length > 0 && expected.length === expectedSet.size &&
        actual.length === actualSet.size && actual.length === expected.length &&
        actual.every(x => expectedSet.has(x.identity) && x.status === "passed"),
      `${label}_INVENTORY_OR_EXECUTION_INVALID`);
      return { expected: expected.length, reported: actual.length,
        passed: actual.filter(x => x.status === "passed").length,
        failed: actual.filter(x => x.status === "failed").length,
        skipped: actual.filter(x => x.status === "skipped").length };
    } catch {
      errors.push(`${label}_EVIDENCE_UNAVAILABLE`);
      return null;
    }
  };
  const transport = verify("TRANSPORT", input.transportInventory, input.transportJUnit);
  const integration = verify("INTEGRATION", input.integrationInventory, input.integrationJUnit);
  return { schemaVersion: 1, scope: "light-day-transport-and-integration",
    fullUnion: "not_run", status: errors.length === 0 ? "pass" : "fail",
    transport, integration, errors };
}

function main() {
  let result;
  try {
    const read = p => fs.readFileSync(p, "utf8");
    const json = p => JSON.parse(read(p));
    const runId = process.env.GITHUB_RUN_ID;
    result = auditLightDay({
      head: process.env.SOURCE_HEAD_SHA, runId, attempt: process.env.GITHUB_RUN_ATTEMPT,
      transportJob: process.env.TRANSPORT_JOB_RESULT,
      integrationJob: process.env.INTEGRATION_JOB_RESULT,
      taxonomy: json(`light-taxonomy/deep-e2e-taxonomy-${runId}-transport-date-check.json`),
      transportAudit: json("light-audit/deep-cancel-audit.json"),
      bootstrap: json("light-bootstrap/bootstrap-diagnostics.json"),
      integrationAudit: json("light-integration/integration-execution-audit.json"),
      transportInventory: json("expected-transport-safe.json"),
      integrationInventory: json("expected-integration-safe.json"),
      transportJUnit: read(`light-junit/junit-e2e-deep-${runId}-transport-date-check.xml`),
      integrationJUnit: read("light-integration/junit-e2e-integration.xml"),
    });
  } catch {
    result = { schemaVersion: 1, scope: "light-day-transport-and-integration",
      fullUnion: "not_run", status: "fail", errors: ["EVIDENCE_UNAVAILABLE"] };
  }
  const summary = "## Deep Light-Day Verdict\n\nOnly transport-date-check and Integration Scenarios; full-six-lane union NOT RUN (not an overall pass).\n\n";
  const report = JSON.stringify(result, null, 2);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary + "~~~json\n" + report + "\n~~~\n");
  console.log(report);
  if (result.status !== "pass") process.exitCode = 1;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
