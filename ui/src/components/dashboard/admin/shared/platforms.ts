import { platformName } from "@/components/dashboard/user/calender/calendar-utils";

export { platformName };
export const platformOptions = ["facebook", "instagram", "threads", "linkedin", "x", "youtube", "tiktok", "pinterest"].map((value) => ({ value, label: platformName(value) }));
