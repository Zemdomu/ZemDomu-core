import { strict as assert } from 'assert';
import { lint, PerformanceDiagnostics } from '../src/index';

PerformanceDiagnostics.resetMetrics();
const perf = new PerformanceDiagnostics();

const html = '<img src="foo.jpg" alt="bar">';
lint(html, { filePath: 'perf.html', perf });

const metrics = PerformanceDiagnostics.getLatestMetrics();
const data = metrics.get('perf.html');
assert.ok(data && typeof data.total === 'number', 'Expected performance metrics');
assert.equal(typeof data['rule:requireAltText'], 'number', 'Expected per-rule timings');

const jsx = 'export default function Page(){return <img src="portrait.png" />}';
const filePath = 'perf.tsx';
const unmeasured = lint(jsx, { filePath });
assert.ok(!PerformanceDiagnostics.getLatestMetrics().has(filePath));
const measured = lint(jsx, { filePath, perf });
assert.deepEqual(measured, unmeasured, 'Performance diagnostics must preserve lint output');
const jsxTimings = PerformanceDiagnostics.getLatestMetrics().get(filePath);
assert.equal(typeof jsxTimings?.parse, 'number');
assert.equal(typeof jsxTimings?.['rule:requireAltText'], 'number');
console.log('performance diagnostics test passed');

