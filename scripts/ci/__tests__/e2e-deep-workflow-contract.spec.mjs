import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import assert from "node:assert/strict";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const workflow = fs.readFileSync(
  path.join(root, ".github/workflows/e2e-deep.yml"),
  "utf8",
);
describe("E2E Deep workflow evidence contract", () => {
  it("keeps schema v2 and uploads schema v3 with the generated inventories", () => {
    assert.match(
      workflow,
      /reports\/deep-e2e-taxonomy-union-\$\{\{ github\.run_id \}\}\.json/,
    );
    assert.match(
      workflow,
      /reports\/deep-e2e-taxonomy-union-v3-\$\{\{ github\.run_id \}\}\.json/,
    );
    assert.match(workflow, /expected-deep-inventory\.json/);
    assert.match(workflow, /expected-integration-inventory\.json/);
  });

  it("uploads and downloads one Playwright JSON result artifact per lane", () => {
    assert.match(
      workflow,
      /name: results-json-deep-\$\{\{ github\.run_id \}\}-\$\{\{ matrix\.artifact_suffix \}\}/,
    );
    assert.match(workflow, /path: \$\{\{ runner\.temp \}\}\/deep-safe\/results\.json/);
    assert.match(
      workflow,
      /pattern: results-json-deep-\$\{\{ github\.run_id \}\}-\*/,
    );
  });

  it("joins Integration evidence to the union using exact-head audit data", () => {
    assert.match(
      workflow,
      /needs:\s*\n\s*- deep-tests-chromium\s*\n\s*- deep-tests-integration/,
    );
    assert.match(
      workflow,
      /if: needs\.deep-tests-integration\.result != 'skipped'/,
    );
    assert.match(workflow, /integration-execution-audit\.json/);
    assert.doesNotMatch(
      workflow,
      /name: Run integration tests[\s\S]{0,1000}PLAYWRIGHT_JUNIT_OUTPUT: 'test-results\/junit-e2e-integration\.xml'/,
    );
    assert.match(workflow, /source_head_sha: process\.env\.SOURCE_HEAD_SHA/);
    assert.match(workflow, /checkout_sha: process\.env\.CHECKOUT_SHA/);
    assert.match(
      workflow,
      /--integration-job-result "\$INTEGRATION_JOB_RESULT"/,
    );
    assert.match(
      workflow,
      /--integration-artifact-name "integration-results-\$\{\{ github\.run_number \}\}"/,
    );
    assert.match(
      workflow,
      /name: Run integration tests[\s\S]{0,1000}PLAYWRIGHT_JUNIT_OUTPUT_FILE: 'test-results\/junit-e2e-integration\.xml'/,
    );
  });

  it("retains lane and Integration evidence for 14 days", () => {
    const resultArtifact = workflow.match(
      /name: results-json-deep-[\s\S]*?retention-days: 14/,
    );
    const integrationArtifact = workflow.match(
      /name: integration-results-[\s\S]*?retention-days: 14/,
    );
    assert.notEqual(resultArtifact, null);
    assert.notEqual(integrationArtifact, null);
  });

  it("uses always() for every lane evidence upload and preserves run identity", () => {
    const laneUploadNames = [
      "e2e-bootstrap-diagnostics",
      "junit-e2e-deep",
      "taxonomy-deep",
      "coverage-deep",
      "cancel-audit-deep",
      "results-json-deep",
    ];
    for (const name of laneUploadNames) {
      assert.match(
        workflow,
        new RegExp(`if: always\\(\\)[\\s\\S]{0,1000}name: ${name}-\\$\\{\\{ github\\.run_id \\}\\}-\\$\\{\\{ matrix\\.artifact_suffix \\}\\}`),
      );
    }
    assert.match(workflow, /name: e2e-bootstrap-diagnostics-\$\{\{ github\.run_id \}\}-\$\{\{ matrix\.artifact_suffix \}\}-\$\{\{ github\.run_attempt \}\}/);
  });

  it("uploads only explicitly staged files or previously redacted bootstrap diagnostics", () => {
    const uploads = workflow.split(/(?=^      - name:)/m).filter(s => s.includes("uses: actions/upload-artifact"));
    assert.equal(uploads.length, 8);
    for (const block of uploads) {
      assert.doesNotMatch(block, /path: *(?:test-results|playwright-report|dist|logs)|^ +expected-.*inventory\.json$/m);
      assert.match(block, /runner\.temp \}\}\/deep-safe\/|reports\/e2e-bootstrap\/bootstrap-diagnostics\.json/);
    }
  });

  it("collects all six cancellation audits, bootstrap diagnostics, attempts, inventories, and JUnit", () => {
    assert.match(workflow, /pattern: cancel-audit-deep-\$\{\{ github\.run_id \}\}-\*/);
    assert.match(workflow, /pattern: e2e-bootstrap-diagnostics-\$\{\{ github\.run_id \}\}-\*/);
    assert.match(workflow, /pattern: results-json-deep-\$\{\{ github\.run_id \}\}-\*/);
    assert.match(workflow, /pattern: junit-e2e-deep-\$\{\{ github\.run_id \}\}-\*/);
    assert.match(workflow, /expected-deep-inventory\.json/);
    assert.match(workflow, /expected-integration-inventory\.json/);
  });

  it("does not silently pass missing evidence and uploads v2/v3 separately", () => {
    assert.match(workflow, /continue-on-error: true[\s\S]{0,220}pattern: results-json-deep-/);
    assert.match(workflow, /if-no-files-found: error/);
    assert.match(workflow, /name: taxonomy-deep-union-\$\{\{ github\.run_id \}\}/);
    assert.match(workflow, /deep-e2e-taxonomy-union-\$\{\{ github\.run_id \}\}\.json/);
    assert.match(workflow, /deep-e2e-taxonomy-union-v3-\$\{\{ github\.run_id \}\}\.json/);
  });

  it("propagates Integration result and source/checkout SHA into the union", () => {
    assert.match(workflow, /needs:\s*\n\s*- deep-tests-chromium\s*\n\s*- deep-tests-integration/);
    assert.match(workflow, /INTEGRATION_JOB_RESULT: \$\{\{ needs\.deep-tests-integration\.result \}\}/);
    assert.match(workflow, /source_head_sha: process\.env\.SOURCE_HEAD_SHA/);
    assert.match(workflow, /checkout_sha: process\.env\.CHECKOUT_SHA/);
    assert.match(workflow, /"checkout_sha": "\$\(git rev-parse HEAD\)"/);
    assert.match(workflow, /--run-attempt "\$\{\{ github\.run_attempt \}\}"/);
  });
});

describe("Deep daily transport and Integration evidence", () => {
  it("requires exact same-head, exact-run transport and Integration inventory; rejects empty, skipped, stale or missing evidence", async () => {
    const { auditLightDay } = await import("../verify-deep-light-day.mjs");
    const head = "a".repeat(40);
    const inventory = { suites: [{ title: "", file: "", specs: [
      { file: "transport.spec.ts", title: "case", tests: [{ projectName: "chromium" }] },
    ] }] };
    const integrationInventory = { suites: [{ title: "", file: "", specs: [ 
      { file: "integration.spec.ts", title: "case", tests: [{ projectName: "chromium" }] },
    ] }] };
    const junit = (file, body = "") => `<testsuite><testcase classname="${file}" name="case">${body}</testcase></testsuite>`;
    const input = {
      head, runId: "123", attempt: "1", transportJob: "success", integrationJob: "success",
      taxonomy: { schemaVersion: 2, status: "available", metadata: { headSha: head, lane: "transport-date-check" }, failed: 0, failureKeys: [] },
      bootstrap: { error: null, pageErrors: [], requestFailures: [] },
      transportAudit: { head_sha: head, checkout_sha: head, lane: "transport-date-check", setup_failure_step: "none", direct_cancellation: false, deep_tests_outcome: "success" },
      integrationAudit: { source_head_sha: head, checkout_sha: head, test_outcome: "success" },
      transportInventory: inventory, integrationInventory,
      transportJUnit: junit("transport.spec.ts"), integrationJUnit: junit("integration.spec.ts"),
    };
    assert.equal(auditLightDay(input).status, "pass");
    for (const patch of [
      { transportJob: "failure" }, { transportJob: "cancelled" }, { integrationJob: "skipped" },
      { integrationJob: "failure" }, { transportAudit: null }, { integrationAudit: null }, { bootstrap: null },
      { bootstrap: { ...input.bootstrap, pageErrors: ["error"] } },
      { bootstrap: { ...input.bootstrap, requestFailures: [{}] } },
      { bootstrap: { ...input.bootstrap, error: "error" } },
      { runId: "" }, { attempt: "2" },
      { taxonomy: { ...input.taxonomy, metadata: { ...input.taxonomy.metadata, headSha: "b".repeat(40) } } },
      { taxonomy: { ...input.taxonomy, failed: 1, failureKeys: ["x"] } },
      { transportAudit: { ...input.transportAudit, direct_cancellation: true } },
      { transportAudit: { ...input.transportAudit, deep_tests_outcome: "skipped" } },
      { integrationAudit: { ...input.integrationAudit, checkout_sha: "b".repeat(40) } },
      { integrationAudit: { ...input.integrationAudit, test_outcome: "failure" } },
      { transportJUnit: "<testsuite/>" },
      { transportJUnit: junit("transport.spec.ts", "<skipped/>") },
      { integrationJUnit: junit("integration.spec.ts", "<failure/>") },
      { integrationJUnit: junit("wrong.spec.ts") },
      { integrationJUnit: junit("integration.spec.ts") + junit("integration.spec.ts") },
      { integrationInventory: { suites: [] } },
    ]) assert.equal(auditLightDay({ ...input, ...patch }).status, "fail", JSON.stringify(patch));
  });
});

describe("Deep schedule routing", () => {
  it("executes the real selector for every weekday and both manual lanes", async () => {
    const { parse } = await import("yaml");
    const { spawnSync } = await import("node:child_process");
    const os = await import("node:os");
    const config = parse(workflow);
    const schedules = config.on.schedule.map(s => s.cron);
    assert.deepEqual(schedules, ["0 2 * * 1-6", "0 2 * * 0"]);
    const selector = config.jobs["select-deep-lanes"].steps.find(s => s.id === "emit");
    assert.equal(selector.env.SCHEDULE_CRON, "${{ github.event.schedule }}");
    const script = selector.run.match(/node <<'NODE'\n([\s\S]*?)\nNODE/)[1];
    const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), "deep-routing-"));
    const invoke = (event, cron = "", lane = "") => {
      const out = path.join(outputDir, "out");
      fs.rmSync(out, { force: true });
      const r = spawnSync(process.execPath, ["-e", script], {
        env: { ...process.env, EVENT_NAME: event, SCHEDULE_CRON: cron, INPUT_LANE: lane, GITHUB_OUTPUT: out },
        encoding: "utf8",
      });
      if (r.status !== 0) return null;
      const v = fs.readFileSync(out, "utf8").match(/matrix<<EOF\n(.*)\nEOF\nscope=(.*)\n/);
      return { lanes: JSON.parse(v[1]).include.map(l => l.lane), scope: v[2] };
    };
    const full = ["app-a11y", "fixture-memory", "sp-stub", "transport-date-check", "implementation-hot", "general"];
    try {
      for (let day = 0; day < 7; day++) {
        const matching = schedules.filter(s => {
          const d = s.split(" ").at(-1);
          return d === "0" ? day === 0 : day >= 1 && day <= 6;
        });
        assert.equal(matching.length, 1, "exactly one scheduled trigger per weekday");
        assert.deepEqual(invoke("schedule", matching[0]), day === 0
          ? { lanes: full, scope: "full" }
          : { lanes: ["transport-date-check"], scope: "light" });
      }
      for (const event of ["push", "pull_request"]) assert.deepEqual(invoke(event), { lanes: full, scope: "full" });
      assert.deepEqual(invoke("workflow_dispatch", "", "all"), { lanes: full, scope: "full" });
      assert.deepEqual(invoke("workflow_dispatch", "", ""), { lanes: full, scope: "full" });
      assert.deepEqual(invoke("workflow_dispatch", "", "transport-date-check"), { lanes: ["transport-date-check"], scope: "manual-single" });
      assert.equal(invoke("workflow_dispatch", "", "bad-lane"), null);
      for (const cron of ["", "0 2 * * *", "0 4 * * 0"]) assert.equal(invoke("schedule", cron), null);
      assert.equal(invoke("unknown"), null);
    } finally { fs.rmSync(outputDir, { recursive: true, force: true }); }
  });

  it("keeps integration and all six-lane evidence on full days and never emits a false union on light days", async () => {
    const { parse } = await import("yaml");
    const c = parse(workflow), jobs = c.jobs;
    assert.deepEqual(c.on.push.branches, ["main"]);
    assert.deepEqual(c.on.pull_request.branches, ["main"]);
    assert.deepEqual(c.on.workflow_dispatch.inputs.lane.options, ["all", "transport-date-check"]);
    assert.equal(jobs["deep-tests-integration"].if, "github.event_name == 'schedule' || (github.event_name == 'workflow_dispatch' && inputs.lane != 'transport-date-check')");
    assert.equal(jobs["deep-lane-union-audit"].if, "always() && needs.select-deep-lanes.outputs.scope != 'light' && (github.event_name != 'workflow_dispatch' || inputs.lane != 'transport-date-check')");
    const light = jobs["deep-light-day-verdict"];
    assert.equal(light.if, "always() && github.event_name == 'schedule' && needs.select-deep-lanes.outputs.scope == 'light'");
    assert.deepEqual(new Set(light.needs), new Set(["select-deep-lanes","deep-tests-chromium","deep-tests-integration"]));
    assert.equal(c.concurrency["cancel-in-progress"], "${{ github.event_name != 'schedule' }}");
    assert.match(c.concurrency.group, /github\.event_name == 'schedule' && format\('e2e-deep-schedule-\{0\}-\{1\}', github\.event\.schedule, github\.ref\)/);
    assert.match(c.concurrency.group, /e2e-deep-single-\{0\}-\{1\}/);
    assert.match(c.concurrency.group, /e2e-deep-\{0\}/);
    assert.equal(light.steps.find(s => s.name === "Establish verified loopback-only namespace").run, "bash scripts/ci/browser-step-isolated.sh setup");
    assert.equal(light.steps.find(s => s.name === "Verify only daily scope (not full union)").if, "always()");
    assert.equal(light.steps.filter(s => s.uses?.startsWith("actions/download-artifact")).length, 5);
    assert.equal(light.steps.some(s => s.uses?.startsWith("actions/upload-artifact")), false);
    assert.doesNotMatch(JSON.stringify(light), /secrets\.|merge-deep-e2e-lanes\.mjs/);
  });
});
