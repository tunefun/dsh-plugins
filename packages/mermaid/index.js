/**
 * Host half of the Mermaid bundle.
 *
 * The bundle exists to make the Client half loadable: the Loader entry declared
 * in `cordis.patch.yml` gives the Client module system the package to scan, and
 * the Client module registers the Markdown fence layer. Nothing model-facing or
 * Host-facing is registered here.
 */
export function apply() {}
