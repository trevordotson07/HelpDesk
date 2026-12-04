export type OrganizationTheme = "light" | "dark";

export interface OrganizationBranding {
  name: string;
  logoUrl: string | null;
  brandColor: string | null;
  defaultTheme: OrganizationTheme;
}
