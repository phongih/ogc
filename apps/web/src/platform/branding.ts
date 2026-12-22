// BR-1: the school's logo beside OGC's in the header — asked once per organization. The Brand
// page calls brandingChanged() after a change so the header asks again.
export const logoSeen = new Map<string, string | null>();
export const BRANDING_EVENT = "ogc:branding";
export function brandingChanged() {
  logoSeen.clear();
  window.dispatchEvent(new Event(BRANDING_EVENT));
}
