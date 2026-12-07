export type ThemePreference = "organization" | "device" | "light" | "dark";

export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
  roles: string[];
  permissions?: string[];
  teamIds: string[];
  themePreference?: ThemePreference;
  avatarDataUrl?: string | null;
  mustChangePassword?: boolean;
}

declare module "@nestjs/authentication" {
  interface AuthenticationTypes {
    user: AuthUser;
  }
}
