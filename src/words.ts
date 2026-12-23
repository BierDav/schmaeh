/** Words Schmäh knows about apps, in the language of the interface: what an English word can mean, and what parts of apps are called. */
import { partName, type twoMeanings } from "../shared/texts";
import { t, type Key } from "./i18n";

const meanings: Record<(typeof twoMeanings)[number], Key> = {
  book: "meaningBook", call: "meaningCall", check: "meaningCheck", clear: "meaningClear", close: "meaningClose", contact: "meaningContact",
  copy: "meaningCopy", date: "meaningDate", display: "meaningDisplay", drop: "meaningDrop", exit: "meaningExit", file: "meaningFile",
  follow: "meaningFollow", free: "meaningFree", left: "meaningLeft", light: "meaningLight", like: "meaningLike", match: "meaningMatch",
  open: "meaningOpen", order: "meaningOrder", play: "meaningPlay", post: "meaningPost", record: "meaningRecord", report: "meaningReport",
  return: "meaningReturn", right: "meaningRight", save: "meaningSave", set: "meaningSet", share: "meaningShare", sort: "meaningSort",
  sound: "meaningSound", terms: "meaningTerms", track: "meaningTrack", type: "meaningType", view: "meaningView", vote: "meaningVote",
};

/** The two things a word can mean; none when it is not one of the usual suspects. */
export function meaningsOf(word: string): string[] {
  const key = (meanings as Record<string, Key | undefined>)[word.trim().toLowerCase()];
  return key ? t(key).split("|") : [];
}

const parts: Record<string, Key> = {
  about: "partAbout", account: "partAccount", basket: "partBasket", booking: "partBooking", calendar: "partCalendar", catalogue: "partCatalogue",
  checkout: "partCheckout", common: "partCommon", delivery: "partDelivery", errors: "partErrors", farm: "partFarm", favourites: "partFavourites",
  friends: "partFriends", help: "partHelp", history: "partHistory", home: "partHome", invoice: "partInvoice", login: "partLogin", mail: "partMail",
  map: "partMap", messages: "partMessages", navigation: "partNavigation", notifications: "partNotifications", orders: "partOrders",
  payment: "partPayment", product: "partProduct", profile: "partProfile", recipes: "partRecipes", reviews: "partReviews", search: "partSearch",
  settings: "partSettings", shop: "partShop", signin: "partSignin", weather: "partWeather",
};

/** Developers name the parts of an app in English; the usual ones have a name in every language. */
export const partTitle = (part: string): string => {
  const known = Object.hasOwn(parts, part) ? parts[part] : undefined;
  return known ? t(known) : partName(part);
};
