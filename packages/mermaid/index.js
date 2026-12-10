/**
 * Host half of the Mermaid bundle.
 *
 * The bundle exists so the Web client can render ```mermaid fences, and this half
 * has exactly one Host-side job: tell the model that it can. Without it the model
 * has no way to know this deployment renders diagrams, so it writes prose where a
 * diagram would be clearer.
 *
 * The section follows the shipped `ui:*` contributors (see
 * `dsh-deliverable-file-references`): UI guidance lives near the end of the prompt,
 * after tool instructions and before the deployment persona suffix.
 */

/**
 * Diagram guidance, modelled on the bounded `ui:*` sections the shipped bundles
 * register: what renders, and when a diagram is worth writing.
 */
const GUIDANCE = 'This chat renders ```mermaid fenced code blocks as diagrams for the user, following the '
  + 'light or dark theme and appearing once your reply settles. Use one when a diagram explains structure '
  + 'better than prose — flows, sequences, state machines, entity relationships, timelines — and keep it '
  + 'compact enough to read in a chat column.'

/**
 * Position just after the web-surface description and before the deployment
 * persona suffix (`WEB_SURFACE: 10100`, suffix `10200` in the prompt order table);
 * external contributors may use any finite order.
 */
const ORDER = 10150

/** Prompt registry: this bundle's only Host dependency. */
export const inject = ['systemPrompt']

/**
 * Register the Web diagram guidance.
 * @param ctx - host plugin context carrying the prompt registry.
 */
export function apply(ctx) {
  ctx.systemPrompt.section({ name: 'ui:mermaid', order: ORDER, text: GUIDANCE })
}
