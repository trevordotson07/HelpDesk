import type { SVGProps } from "react";
import building from "./assets/untitled-ui-icons/building-01.svg?raw";
import clock from "./assets/untitled-ui-icons/clock.svg?raw";
import fileAttachment from "./assets/untitled-ui-icons/file-attachment-03.svg?raw";
import help from "./assets/untitled-ui-icons/help-circle.svg?raw";
import home from "./assets/untitled-ui-icons/home-01.svg?raw";
import inbox from "./assets/untitled-ui-icons/inbox-01.svg?raw";
import layers from "./assets/untitled-ui-icons/layers-three-01.svg?raw";
import mail from "./assets/untitled-ui-icons/mail-01.svg?raw";
import settings from "./assets/untitled-ui-icons/settings-01.svg?raw";
import ticket from "./assets/untitled-ui-icons/ticket-01.svg?raw";
import userCheck from "./assets/untitled-ui-icons/user-check-01.svg?raw";
import users from "./assets/untitled-ui-icons/users-01.svg?raw";

const icons = {
  building,
  clock,
  fileAttachment,
  help,
  home,
  inbox,
  layers,
  mail,
  settings,
  ticket,
  userCheck,
  users,
} as const;

export type UuiIconName = keyof typeof icons;

type UuiIconProps = Omit<SVGProps<SVGSVGElement>, "name"> & {
  name: UuiIconName;
  size?: number;
};

export function UuiIcon({ name, size = 20, ...props }: UuiIconProps) {
  const contents = icons[name].match(/<svg[^>]*>([\s\S]*?)<\/svg>/)?.[1] ?? "";

  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      {...props}
      dangerouslySetInnerHTML={{ __html: contents }}
    />
  );
}
