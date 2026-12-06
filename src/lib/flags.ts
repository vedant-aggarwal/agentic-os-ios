// Build flags. Dev labs are test pages for the web preview (the mood pet's /petlab, the projects fan's
// /work/fan-lab): reachable in a dev build only. A release build redirects their paths and links to them.
export const DEV_LABS = __DEV__;
