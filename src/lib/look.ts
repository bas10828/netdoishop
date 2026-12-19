// What the storefront scenery shows: the time of day in Thailand, plus a
// festival when one is on. Outside festivals the mountain carries the network.
export type TimeOfDay = "morning" | "afternoon" | "evening" | "night";
export type Festival = "christmas" | "newyear";
export type Look = {
  time: TimeOfDay;
  festival: Festival | null;
  yearBE: number; // the year New Year greetings welcome
};

export function getLook(now: Date): Look {
  // Thailand is UTC+7 all year, so shift and read the UTC fields.
  const th = new Date(now.getTime() + 7 * 60 * 60 * 1000);
  const month = th.getUTCMonth() + 1;
  const day = th.getUTCDate();
  const hour = th.getUTCHours();

  let time: TimeOfDay = "night";
  if (hour >= 5 && hour < 10) time = "morning";
  else if (hour >= 10 && hour < 16) time = "afternoon";
  else if (hour >= 16 && hour < 19) time = "evening";

  // Every year: 19-26 Dec is Christmas, 27 Dec - 5 Jan is New Year.
  let festival: Festival | null = null;
  if (month === 12 && day >= 19 && day <= 26) festival = "christmas";
  else if ((month === 12 && day >= 27) || (month === 1 && day <= 5)) festival = "newyear";

  return { time, festival, yearBE: th.getUTCFullYear() + 543 + (month === 12 ? 1 : 0) };
}

export type LookParams = { season?: string; time?: string };

const TIMES: string[] = ["morning", "afternoon", "evening", "night"];

// Today's look, unless the URL previews another one:
// `?season=christmas|newyear|none` and/or `?time=morning|afternoon|evening|night`.
export function resolveLook(params: LookParams): Look {
  const look = getLook(new Date());
  if (params.season === "christmas" || params.season === "newyear") look.festival = params.season;
  else if (params.season === "none") look.festival = null;
  if (params.time && TIMES.includes(params.time)) look.time = params.time as TimeOfDay;
  return look;
}

// Evening and night put the page itself on a dark background.
export const isDark = (look: Look) => look.time === "evening" || look.time === "night";
