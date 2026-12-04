import type { SVGProps } from "react";
import archive from "../assets/untitled-ui-icons/archive.svg?raw";
import arrowUpRight from "../assets/untitled-ui-icons/arrow-up-right.svg?raw";
import alertCircle from "../assets/untitled-ui-icons/alert-circle.svg?raw";
import bell from "../assets/untitled-ui-icons/bell-01.svg?raw";
import building from "../assets/untitled-ui-icons/building-01.svg?raw";
import calendar from "../assets/untitled-ui-icons/calendar.svg?raw";
import check from "../assets/untitled-ui-icons/check.svg?raw";
import checkCircle from "../assets/untitled-ui-icons/check-circle.svg?raw";
import chevronDown from "../assets/untitled-ui-icons/chevron-down.svg?raw";
import clock from "../assets/untitled-ui-icons/clock.svg?raw";
import dotsHorizontal from "../assets/untitled-ui-icons/dots-horizontal.svg?raw";
import fileAttachment from "../assets/untitled-ui-icons/file-attachment-03.svg?raw";
import filter from "../assets/untitled-ui-icons/filter-lines.svg?raw";
import help from "../assets/untitled-ui-icons/help-circle.svg?raw";
import home from "../assets/untitled-ui-icons/home-01.svg?raw";
import inbox from "../assets/untitled-ui-icons/inbox-01.svg?raw";
import laptop from "../assets/untitled-ui-icons/laptop-02.svg?raw";
import layers from "../assets/untitled-ui-icons/layers-three-01.svg?raw";
import lifeBuoy from "../assets/untitled-ui-icons/life-buoy-01.svg?raw";
import mail from "../assets/untitled-ui-icons/mail-01.svg?raw";
import menu from "../assets/untitled-ui-icons/menu-01.svg?raw";
import packageCheck from "../assets/untitled-ui-icons/package-check.svg?raw";
import plus from "../assets/untitled-ui-icons/plus.svg?raw";
import search from "../assets/untitled-ui-icons/search-lg.svg?raw";
import settings from "../assets/untitled-ui-icons/settings-01.svg?raw";
import ticket from "../assets/untitled-ui-icons/ticket-01.svg?raw";
import trendUp from "../assets/untitled-ui-icons/trend-up-01.svg?raw";
import user from "../assets/untitled-ui-icons/user-01.svg?raw";
import userCheck from "../assets/untitled-ui-icons/user-check-01.svg?raw";
import userPlus from "../assets/untitled-ui-icons/user-plus-01.svg?raw";
import users from "../assets/untitled-ui-icons/users-01.svg?raw";
import xClose from "../assets/untitled-ui-icons/x-close.svg?raw";

const icons = {
  archive,
  arrowUpRight,
  alertCircle,
  bell,
  building,
  calendar,
  check,
  checkCircle,
  chevronDown,
  clock,
  dotsHorizontal,
  fileAttachment,
  filter,
  help,
  home,
  inbox,
  laptop,
  layers,
  lifeBuoy,
  mail,
  menu,
  packageCheck,
  plus,
  search,
  settings,
  ticket,
  trendUp,
  user,
  userCheck,
  userPlus,
  users,
  xClose,
} as const;

export type UuiIconName = keyof typeof icons;

type UuiIconProps = Omit<SVGProps<SVGSVGElement>, "name"> & {
  name: UuiIconName;
  size?: number;
};

export function UuiIcon({ name, size = 20, ...props }: UuiIconProps) {
  const source = icons[name];
  const contents = source.match(/<svg[^>]*>([\s\S]*?)<\/svg>/)?.[1] ?? "";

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
