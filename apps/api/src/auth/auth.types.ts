export type ThemePreference = "organization" | "light" | "dark";

export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
  roles: string[];
  permissions?: string[];
  teamIds: string[];
  themePreference?: ThemePreference;
  mustChangePassword?: boolean;
}

declare module "@nestjs/authentication" {
  interface AuthenticationTypes {
    user: AuthUser;
  }
}
