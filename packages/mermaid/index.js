/**
 * Host half of the Mermaid bundle.
 *
 * The bundle exists so the Web client can render ```mermaid fences, and this half
 * has exactly one Host-side job: tell the model that it can. Without it the model
 * has no way to know this deployment renders diagrams, so it writes prose where a
 * diagram would be clearer.
 *
 * The section follows the shipped `ui:*` contributors (see
 * `dsh-deliverable-file-references`): UI and presentation guidance lives with the
 * reusable instructions, before the local paths and endpoints that follow them.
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
 * Position in the reusable-instruction band of the prompt order table: after
 * `DELIVERABLE_FILE_REFERENCES` (9000, how to present results and file links) and
 * before the local-facts sections (`WEB_SURFACE` 10100 and later, which the table
 * documents as following reusable instructions). Diagram guidance is presentation
 * advice, so it belongs beside the other presentation advice rather than among the
 * local paths and endpoints.
 *
 * Sharing a number with another contributor is legal — equal orders sort by name
 * (code-unit order) — so a second diagram bundle lands in the same block
 * deterministically.
 */
const ORDER = 9500

/** Prompt registry: this bundle's only Host dependency. */
export const inject = ['systemPrompt']

/**
 * Register the Web diagram guidance.
 * @param ctx - host plugin context carrying the prompt registry.
 */
export function apply(ctx) {
  ctx.systemPrompt.section({ name: 'ui:mermaid', order: ORDER, text: GUIDANCE })
}
