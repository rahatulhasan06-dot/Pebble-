import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseAgentPlanSteps,
  buildMultiAgentPlannerPrompt,
  buildMultiAgentStepPrompt,
} from './multi-agent-planner';

describe('multi-agent planner', () => {
  it('parses fenced JSON step plans cleanly', () => {
    const raw = `Here is the plan:\n\`\`\`json
{
  "steps": [
    { "title": "Audit API Surface", "role": "Security Architect", "objective": "Map all endpoints" },
    { "title": "Implement Tests", "role": "QA Engineer", "objective": "Write regression tests" },
    { "title": "Rollout Checklist", "role": "Release Lead", "objective": "Create launch checklist" }
  ]
}
\`\`\``;
    const steps = parseAgentPlanSteps(raw, 'Launch API');
    assert.equal(steps.length, 3);
    assert.equal(steps[0].title, 'Audit API Surface');
    assert.equal(steps[0].role, 'Security Architect');
    assert.equal(steps[0].status, 'Pending');
    assert.equal(steps[2].step, 3);
  });

  it('falls back to numbered markdown lists when JSON is omitted', () => {
    const raw = `1. Scope Discovery: Identify key personas\n2. Prototype Build: Draft architecture\n3. Final QA: Verify edge cases`;
    const steps = parseAgentPlanSteps(raw, 'Build prototype');
    assert.equal(steps.length, 3);
    assert.equal(steps[0].title, 'Scope Discovery');
    assert.equal(steps[1].objective, 'Draft architecture');
  });

  it('builds goal-derived fallback steps when output is unparseable', () => {
    const steps = parseAgentPlanSteps('Not a structured list', 'Migrate billing service');
    assert.equal(steps.length, 3);
    assert.ok(steps[0].objective.includes('Migrate billing service'));
  });

  it('formats planner and step execution prompts with prior context', () => {
    const planPrompt = buildMultiAgentPlannerPrompt('Ship v2', 'Concise');
    assert.ok(planPrompt.includes('Ship v2'));
    assert.ok(planPrompt.includes('"steps"'));

    const stepPrompt = buildMultiAgentStepPrompt({
      goal: 'Ship v2',
      step: {
        step: 2,
        title: 'Write QA Plan',
        role: 'QA Engineer',
        objective: 'Cover checkout edge cases',
        status: 'In Progress',
      },
      totalSteps: 3,
      priorOutputs: [{ step: 1, title: 'Scope', output: 'Checkout uses Stripe' }],
      detailLevel: 'Comprehensive',
    });
    assert.ok(stepPrompt.includes('Step 2 of 3'));
    assert.ok(stepPrompt.includes('Checkout uses Stripe'));
  });
});
