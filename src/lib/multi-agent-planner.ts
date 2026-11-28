export interface MultiAgentPlanStep {
  step: number;
  title: string;
  role: string;
  objective: string;
  status: 'Pending' | 'In Progress' | 'Completed' | 'Failed';
  output?: string;
}

/**
 * Parses a structured JSON step plan (or numbered markdown list fallback) returned by the planner model
 * into 2..5 actionable execution steps.
 */
export function parseAgentPlanSteps(
  rawResponse: string,
  fallbackGoal: string
): MultiAgentPlanStep[] {
  const cleaned = String(rawResponse || '').trim();

  // 1. Try fenced or inline JSON array / object with `steps`
  const jsonBlockMatch =
    cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i) ||
    cleaned.match(/(\{[\s\S]*"steps"[\s\S]*\}|\[[\s\S]*\])/);

  if (jsonBlockMatch) {
    try {
      const parsed = JSON.parse(jsonBlockMatch[1].trim());
      const rawArray = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.steps)
        ? parsed.steps
        : [];
      const mapped = rawArray
        .filter((item: unknown) => item && typeof item === 'object')
        .slice(0, 5)
        .map((item: Record<string, unknown>, idx: number): MultiAgentPlanStep => ({
          step: idx + 1,
          title:
            typeof item.title === 'string' && item.title.trim()
              ? item.title.trim().slice(0, 120)
              : `Phase ${idx + 1}`,
          role:
            typeof item.role === 'string' && item.role.trim()
              ? item.role.trim().slice(0, 60)
              : 'Specialist Agent',
          objective:
            typeof item.objective === 'string' && item.objective.trim()
              ? item.objective.trim().slice(0, 320)
              : typeof item.title === 'string'
              ? item.title.trim()
              : fallbackGoal,
          status: 'Pending',
        }));

      if (mapped.length >= 2) {
        return mapped;
      }
    } catch {
      // Fall through to numbered-line parser
    }
  }

  // 2. Fallback: extract numbered markdown lines ("1. Step Title: objective...")
  const numberedLines = cleaned
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => /^\d+\.\s+/.test(l))
    .slice(0, 5);

  if (numberedLines.length >= 2) {
    return numberedLines.map((line, idx) => {
      const stripped = line.replace(/^\d+\.\s+/, '').replace(/\*\*/g, '').trim();
      const [titlePart, ...rest] = stripped.split(/:\s+|—\s+|-\s+/);
      return {
        step: idx + 1,
        title: (titlePart || stripped).slice(0, 120),
        role: idx === 0 ? 'Research & Discovery' : idx === numberedLines.length - 1 ? 'QA & Synthesis' : 'Execution Specialist',
        objective: rest.length > 0 ? rest.join(': ').slice(0, 320) : stripped.slice(0, 320),
        status: 'Pending',
      };
    });
  }

  // 3. Deterministic 3-step fallback derived from the user's actual goal
  const shortGoal = fallbackGoal.trim().slice(0, 120) || 'the user objective';
  return [
    {
      step: 1,
      title: 'Requirements & Constraints Analysis',
      role: 'Architect',
      objective: `Define clear scope, assumptions, risks, and success criteria for: ${shortGoal}`,
      status: 'Pending',
    },
    {
      step: 2,
      title: 'Core Solution & Deliverable Blueprint',
      role: 'Lead Specialist',
      objective: `Produce the concrete implementation plan, milestones, and structured artifacts for: ${shortGoal}`,
      status: 'Pending',
    },
    {
      step: 3,
      title: 'Verification Checklist & Launch Readiness',
      role: 'QA Reviewer',
      objective: `Audit edge cases, risk mitigations, and final next actions for: ${shortGoal}`,
      status: 'Pending',
    },
  ];
}

export function buildMultiAgentPlannerPrompt(
  goal: string,
  detailLevel: 'Concise' | 'Comprehensive'
): string {
  return `You are the Lead Orchestrator in a multi-agent workflow.
Decompose the user's goal below into 3 to 4 concrete, sequential specialist steps.
Return ONLY valid JSON matching this exact schema (no prose outside the JSON):
{
  "steps": [
    { "title": "Short step title", "role": "Specialist role (e.g. Architect, Analyst, QA)", "objective": "Exact deliverable this step must produce" }
  ]
}

Detail level: ${detailLevel}
User Goal:
${goal}`;
}

export function buildMultiAgentStepPrompt(params: {
  goal: string;
  step: MultiAgentPlanStep;
  totalSteps: number;
  priorOutputs: Array<{ step: number; title: string; output: string }>;
  detailLevel: 'Concise' | 'Comprehensive';
}): string {
  const priorContext =
    params.priorOutputs.length > 0
      ? `\n\nCompleted prior step outputs:\n${params.priorOutputs
          .map(
            (p) =>
              `### Step ${p.step}: ${p.title}\n${p.output.slice(0, 1400)}`
          )
          .join('\n\n')}`
      : '';

  return `You are acting as the **${params.step.role}** for Step ${params.step.step} of ${params.totalSteps}.

Overall Goal: ${params.goal}
Your Assigned Step: ${params.step.title}
Your Objective: ${params.step.objective}
Detail Level: ${params.detailLevel}${priorContext}

Produce a focused, actionable Markdown deliverable specifically for Step ${params.step.step} without repeating prior steps verbatim.`;
}
