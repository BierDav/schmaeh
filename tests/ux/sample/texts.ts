/**
 * Invented apps for the UX tests and the demo. One text per line:
 *
 *   key = English || Austrian German || what the fake AI writes instead, when it slips
 *
 * `key #count` marks an ICU message with a number argument. The third column is how a real model goes
 * wrong: formal "Sie" in an app that says "du", a noun where a verb belongs, a lost placeholder.
 */
export type SampleText = { key: string; en: string; de: string; slip?: string; arg?: string };

export function parse(table: string): SampleText[] {
  return table.split("\n").map(line => line.trim()).filter(Boolean).map(line => {
    const cut = line.indexOf(" = ");
    const [name, arg] = line.slice(0, cut).split(" #");
    const [en, de, slip] = line.slice(cut + 3).split(" || ");
    if (!name || !en || !de) throw new Error(`Bad sample text: ${line}`);
    return { key: name, en, de, ...(slip ? { slip } : {}), ...(arg ? { arg } : {}) };
  });
}

/** A farm shop: order from farmers nearby, collect on Saturday. */
export const hofladen = parse(`
  home.greeting = Good morning, {{ name }} || Guten Morgen, {{ name }}
  home.season.title = In season now || Gerade in Saison
  home.season.body = Picked this week by farmers within 40 kilometres. || Diese Woche geerntet, von Höfen im Umkreis von 40 Kilometern.
  home.season.action = See what is fresh || Zeig mir, was frisch ist
  home.boxes #count = {count, plural, one {# box left for Saturday} other {# boxes left for Saturday}} || {count, plural, one {Noch # Kiste für Samstag} other {Noch # Kisten für Samstag}}
  home.closed.title = The shop is closed today || Der Laden hat heute zu
  home.closed.body = You can order again from {{ day }}. || Ab {{ day }} kannst du wieder bestellen.
  home.weather = Rain expected on Saturday. Bring a bag that can get wet. || Am Samstag soll es regnen. Nimm eine Tasche mit, die nass werden darf.
  home.nav.shop = Shop || Laden
  home.nav.orders = My orders || Meine Bestellungen
  home.nav.farms = Farms || Höfe
  home.nav.profile = Profile || Profil
  shop.title = What would you like? || Was darf's sein?
  shop.search.placeholder = Search for vegetables, cheese, bread… || Gemüse, Käse, Brot suchen…
  shop.search.empty.title = Nothing found for “{{ query }}” || Nichts gefunden für „{{ query }}“
  shop.search.empty.body = Try a shorter word, or look through the categories. || Versuch es mit einem kürzeren Wort oder schau in die Kategorien. || Versuchen Sie es mit einem kürzeren Wort oder sehen Sie in den Kategorien nach.
  shop.search.empty.action = Show categories || Kategorien zeigen
  shop.filter.title = Filter || Filtern
  shop.filter.organic = Organic only || Nur Bio
  shop.filter.vegan = Vegan || Vegan
  shop.filter.available = Available on Saturday || Am Samstag verfügbar
  shop.filter.reset = Clear filters || Filter löschen
  shop.filter.results #count = {count, plural, one {Show # product} other {Show # products}} || {count, plural, one {# Produkt anzeigen} other {# Produkte anzeigen}}
  shop.sort.fresh = Freshest first || Frischestes zuerst
  shop.sort.price = Cheapest first || Günstigstes zuerst
  shop.sort.near = Nearest farm first || Nächster Hof zuerst
  shop.category.vegetables = Vegetables || Gemüse
  shop.category.fruit = Fruit || Obst
  shop.category.dairy = Milk and cheese || Milch und Käse
  shop.category.bread = Bread and pastries || Brot und Gebäck
  shop.category.meat = Meat and sausage || Fleisch und Wurst
  shop.category.eggs = Eggs || Eier
  shop.category.honey = Honey and jam || Honig und Marmelade
  shop.category.drinks = Juice and cider || Saft und Most
  product.add = Add to basket || In den Korb || In den Warenkorb legen
  product.added = {{ product }} is in your basket || {{ product }} ist im Korb
  product.remove = Take out || Herausnehmen
  product.price.perKilo = {{ price }} per kilo || {{ price }} pro Kilo
  product.price.perPiece = {{ price }} each || {{ price }} pro Stück
  product.stock.low #count = {count, plural, one {Only # left} other {Only # left}} || {count, plural, one {Nur noch # da} other {Nur noch # da}}
  product.stock.none.title = Sold out || Ausverkauft
  product.stock.none.body = {{ farm }} brings more on {{ day }}. || {{ farm }} bringt am {{ day }} Nachschub.
  product.stock.none.action = Tell me when it is back || Sag mir Bescheid
  product.origin = Grown by {{ farm }} in {{ village }} || Von {{ farm }} aus {{ village }}
  product.harvested = Harvested yesterday || Gestern geerntet
  product.organic = Certified organic || Bio-zertifiziert
  product.allergens = Contains {{ allergens }} || Enthält {{ allergens }}
  product.storage.title = How to keep it || So hält es länger
  product.storage.fridge = Keep in the fridge and use within {{ days }} days. || Im Kühlschrank aufheben und innerhalb von {{ days }} Tagen aufbrauchen.
  product.storage.cellar = Keep somewhere dark and cool. || Dunkel und kühl lagern.
  product.review.count #count = {count, plural, =0 {No reviews yet} one {# review} other {# reviews}} || {count, plural, =0 {Noch keine Bewertungen} one {# Bewertung} other {# Bewertungen}}
  product.review.write = Write a review || Bewertung schreiben
  product.share = Share || Teilen || Aktie
  basket.title = Your basket || Dein Korb || Ihr Korb
  basket.empty.title = Your basket is empty || Dein Korb ist leer || Dein Warenkorb ist unbefüllt
  basket.empty.body = Farmers pack on Friday evening. Order before then and collect on Saturday. || Die Höfe packen am Freitagabend. Bestell bis dahin und hol am Samstag ab.
  basket.empty.action = Go to the shop || Ab in den Laden
  basket.items #count = {count, plural, one {# item} other {# items}} || {count, plural, one {# Artikel} other {# Artikel}}
  basket.subtotal = Subtotal || Zwischensumme
  basket.deposit = Deposit for glass jars || Pfand für Gläser
  basket.total = Total || Summe
  basket.note.label = Note for the farmer || Nachricht an den Hof
  basket.note.placeholder = Small potatoes, please || Bitte kleine Erdäpfel
  basket.minimum = Add {{ amount }} more to order. || Noch {{ amount }}, dann kannst du bestellen. || Noch etwas mehr, dann kannst du bestellen.
  basket.remove.title = Take {{ product }} out? || {{ product }} herausnehmen?
  basket.remove.confirm = Take it out || Herausnehmen
  basket.remove.cancel = Keep it || Behalten
  basket.changed.title = A price has changed || Ein Preis hat sich geändert
  basket.changed.body = {{ product }} now costs {{ price }}. || {{ product }} kostet jetzt {{ price }}.
  basket.changed.action = That is fine || Passt
  checkout.title = Almost there || Gleich geschafft
  checkout.pickup.title = Where will you collect it? || Wo holst du ab?
  checkout.pickup.body = The box stays cool until 1 pm. || Die Kiste bleibt bis 13 Uhr gekühlt.
  checkout.pickup.nearest = Nearest to you || Am nächsten bei dir
  checkout.pickup.time = Collect between {{ from }} and {{ to }} || Abholung zwischen {{ from }} und {{ to }}
  checkout.payment.title = How would you like to pay? || Wie möchtest du zahlen? || Wie möchten Sie bezahlen?
  checkout.payment.card = Card || Karte
  checkout.payment.eps = Bank transfer (eps) || Überweisung (eps)
  checkout.payment.cash = Cash on collection || Bar bei Abholung
  checkout.payment.voucher = Voucher || Gutschein
  checkout.voucher.label = Voucher code || Gutschein-Code
  checkout.voucher.apply = Use voucher || Einlösen || Verwenden Sie den Gutschein-Code
  checkout.voucher.invalid = This voucher has expired or was already used. || Der Gutschein ist abgelaufen oder schon eingelöst.
  checkout.voucher.applied = {{ amount }} off || {{ amount }} weniger
  checkout.terms = By ordering you accept the terms. || Mit der Bestellung stimmst du den AGB zu.
  checkout.submit = Order for {{ amount }} || Um {{ amount }} bestellen
  checkout.failed.title = The payment did not go through || Die Zahlung hat nicht geklappt
  checkout.failed.body = Nothing was charged. Check the card or choose another way to pay. || Es wurde nichts abgebucht. Prüf die Karte oder zahl anders.
  checkout.failed.action = Try again || Nochmal versuchen
  checkout.done.title = Thank you, {{ name }}! || Danke, {{ name }}!
  checkout.done.body = We will write to you when your box is packed. || Wir melden uns, sobald deine Kiste gepackt ist. || Wir schreiben Ihnen, wenn Ihre Box gepackt ist.
  checkout.done.action = See my order || Bestellung ansehen
  orders.title = Your orders || Deine Bestellungen
  orders.empty.title = No orders yet || Noch keine Bestellungen
  orders.empty.body = Your first box is waiting. || Deine erste Kiste wartet.
  orders.empty.action = Start shopping || Einkaufen
  orders.number = Order {{ number }} || Bestellung {{ number }}
  orders.again = Order again || Nochmal bestellen
  orders.cancel.action = Cancel order || Bestellung stornieren
  orders.cancel.title = Cancel this order? || Bestellung stornieren?
  orders.cancel.body = The farmer has not started packing yet. You get your money back within three days. || Der Hof hat noch nicht gepackt. Du bekommst dein Geld in drei Tagen zurück.
  orders.cancel.confirm = Cancel it || Stornieren
  orders.cancel.keep = Keep order || Behalten
  orders.cancel.tooLate = This order is already packed and can no longer be cancelled. || Die Kiste ist schon gepackt, stornieren geht nicht mehr.
  orders.receipt = Download receipt || Rechnung herunterladen
  orders.problem.title = Something wrong with your box? || Stimmt was nicht mit deiner Kiste?
  orders.problem.body = Take a photo and tell us what is missing or damaged. || Mach ein Foto und sag uns, was fehlt oder kaputt ist.
  orders.problem.action = Report a problem || Problem melden
  farm.title = Farms near you || Höfe in deiner Nähe
  farm.distance = {{ distance }} km away || {{ distance }} km entfernt
  farm.open = Open || Geöffnet || Öffnen
  farm.closed = Closed || Geschlossen
  farm.hours = Open {{ from }} to {{ to }} || Offen von {{ from }} bis {{ to }}
  farm.follow = Follow || Folgen
  farm.following = You follow {{ farm }} || Du folgst {{ farm }}
  farm.products #count = {count, plural, one {# product} other {# products}} || {count, plural, one {# Produkt} other {# Produkte}}
  farm.story.title = About the farm || Über den Hof
  farm.visit.title = Come and visit || Komm vorbei
  farm.visit.body = Call first, so someone is in the yard. || Ruf vorher an, damit wer am Hof ist.
  farm.visit.action = Call || Anrufen || Anruf
  profile.title = Profile || Profil
  profile.name = Name || Name
  profile.email = Email || E-Mail
  profile.phone.label = Phone || Telefon
  profile.phone.hint = Only the farmer sees it, on the day you collect. || Nur der Hof sieht sie, und nur am Abholtag.
  profile.save = Save || Speichern
  profile.saved = Saved || Gespeichert
  profile.language = Language || Sprache
  profile.theme.label = Appearance || Aussehen
  profile.theme.dark = Dark || Dunkel
  profile.theme.light = Light || Hell || Leicht
  profile.newsletter.title = Friday letter || Freitagspost
  profile.newsletter.body = What is ripe, what is new, one recipe. || Was reif ist, was neu ist, ein Rezept.
  profile.signOut = Sign out || Abmelden
  profile.delete.title = Delete your account? || Konto löschen?
  profile.delete.body = Your orders, reviews and vouchers are deleted. This cannot be undone. || Deine Bestellungen, Bewertungen und Gutscheine werden gelöscht. Das lässt sich nicht rückgängig machen. || Ihre Bestellungen, Bewertungen und Gutscheine werden gelöscht. Dies kann nicht rückgängig gemacht werden.
  profile.delete.confirm = Delete account || Konto löschen
  profile.delete.cancel = Keep account || Konto behalten
  signin.title = Welcome back || Schön, dass du wieder da bist
  signin.email.label = Your email || Deine E-Mail
  signin.email.invalid = This does not look like an email address. || Das sieht nicht nach einer E-Mail-Adresse aus.
  signin.code.title = Check your inbox || Schau in dein Postfach
  signin.code.body = We sent a code to {{ email }}. It works for ten minutes. || Wir haben einen Code an {{ email }} geschickt. Er gilt zehn Minuten.
  signin.code.resend = Send a new code || Neuen Code schicken
  signin.code.wrong = That code is not right. {{ attempts }} tries left. || Der Code stimmt nicht. Noch {{ attempts }} Versuche.
  signin.submit = Continue || Weiter
  signin.terms = Terms || AGB || Begriffe
  errors.offline.title = No connection || Keine Verbindung
  errors.offline.body = Your basket is saved on this phone. || Dein Korb ist am Handy gespeichert.
  errors.offline.action = Try again || Nochmal versuchen
  errors.server.title = That did not work || Das hat nicht geklappt
  errors.server.body = It is our fault, not yours. Try again in a minute. || Das liegt an uns, nicht an dir. Versuch es in einer Minute nochmal.
  errors.notFound = This page does not exist any more. || Diese Seite gibt es nicht mehr.
  errors.outdated.title = Please update the app || Bitte aktualisiere die App
  errors.outdated.body = This version is too old to order with. || Mit dieser Version kannst du nicht mehr bestellen.
  errors.outdated.action = Update || Aktualisieren
  push.packed.title = Your box is packed || Deine Kiste ist gepackt
  push.packed.body = Collect it tomorrow from {{ time }} at {{ place }}. || Hol sie morgen ab {{ time }} bei {{ place }}.
  push.reminder.title = Collection closes at 1 pm || Abholung nur bis 13 Uhr
  push.reminder.body = Your box is still here. || Deine Kiste steht noch da.
  push.cancelled.title = {{ farm }} had to cancel || {{ farm }} musste absagen
  push.cancelled.body = You get {{ amount }} back. || Du bekommst {{ amount }} zurück.
  push.season.title = The first {{ product }} are here || Die ersten {{ product }} sind da
  push.season.body = Usually gone by noon. || Meistens zu Mittag schon weg.
  mail.welcome.subject = Welcome to Hofladen || Willkommen bei Hofladen
  mail.welcome.body = Good to have you. Order by Friday, collect on Saturday, that is all there is to it. || Schön, dass du da bist. Bis Freitag bestellen, am Samstag abholen, mehr ist es nicht.
  mail.receipt.subject = Your receipt for order {{ number }} || Deine Rechnung zur Bestellung {{ number }}
  mail.receipt.body = Thank you for buying from {{ farm }}. || Danke für deinen Einkauf bei {{ farm }}.
  mail.voucher.subject = {{ name }} sent you a voucher || {{ name }} schenkt dir einen Gutschein
  mail.voucher.body = It is worth {{ amount }} and works for a year. || Er ist {{ amount }} wert und gilt ein Jahr.
  help.title = How can we help? || Wie können wir helfen?
  help.collect.question = What if I cannot collect my box? || Was, wenn ich nicht abholen kann?
  help.collect.answer = Someone else can come. They only need the order number. || Es kann auch wer anderer kommen. Die Bestellnummer reicht.
  help.quality.question = What if something is not good? || Was, wenn etwas nicht passt?
  help.quality.answer = Send us a photo. You get your money back. || Schick uns ein Foto. Du bekommst dein Geld zurück.
  help.glass.question = What happens with the glass jars? || Was passiert mit den Gläsern?
  help.glass.answer = Bring them back clean and get the deposit back. || Bring sie sauber zurück, dann gibt's das Pfand retour.
  help.contact.title = Still stuck? || Hilft alles nichts?
  help.contact.body = Resi answers, Monday to Friday. || Die Resi antwortet, Montag bis Freitag.
  help.contact.action = Write to us || Schreib uns
`);

/** Names that appear in many places; they fill the farm shop up to a realistic size. */
const goods = parse(`
  potatoes = Potatoes || Erdäpfel
  carrots = Carrots || Karotten
  tomatoes = Tomatoes || Paradeiser
  cauliflower = Cauliflower || Karfiol
  beans = Green beans || Fisolen
  corn = Sweetcorn || Kukuruz
  pumpkin = Pumpkin || Kürbis
  lettuce = Lettuce || Häuptelsalat
  lambs = Lamb's lettuce || Vogerlsalat
  horseradish = Horseradish || Kren
  redcabbage = Red cabbage || Rotkraut
  brussels = Brussels sprouts || Kohlsprossen
  porcini = Porcini || Steinpilze
  chanterelles = Chanterelles || Eierschwammerl
  apricots = Apricots || Marillen
  plums = Plums || Zwetschken
  cherries = Cherries || Kirschen
  redcurrants = Redcurrants || Ribisel
  apples = Apples || Äpfel
  pears = Pears || Birnen
  milk = Fresh milk || Frischmilch
  curd = Curd cheese || Topfen
  cream = Sour cream || Sauerrahm
  whipping = Whipping cream || Schlagobers
  mountain = Mountain cheese || Bergkäse
  rolls = Bread rolls || Semmeln
  rye = Rye bread || Roggenbrot
  minced = Minced meat || Faschiertes
  smoked = Smoked sausage || Selchwurst
  honey = Forest honey || Waldhonig
  juice = Apple juice || Apfelsaft
  cider = Cider || Most
`);
for (const { key, en, de } of goods) {
  hofladen.push({ key: `catalogue.${key}.name`, en, de });
  hofladen.push({ key: `catalogue.${key}.alert`, en: `${en}: back in stock on Saturday`, de: `${de}: ab Samstag wieder da` });
  hofladen.push({ key: `recipes.${key}.title`, en: `Three things to cook with: ${en}`, de: `Drei Ideen für die Küche: ${de}` });
  hofladen.push({ key: `catalogue.${key}.note`, en: `${en} from this week's harvest. Tastes best right away.`, de: `${de} aus der Ernte dieser Woche. Schmeckt gleich am besten.` });
}
const villages = ["Retz", "Mistelbach", "Laa an der Thaya", "Hollabrunn", "Eggenburg", "Poysdorf", "Zwettl", "Horn", "Krems", "Tulln", "Stockerau", "Korneuburg", "Gmünd", "Melk", "Bruck"];
for (const village of villages) {
  const key = village.toLowerCase().replace(/[^a-z]+/g, "");
  hofladen.push({ key: `pickup.${key}.name`, en: `Farm shop ${village}`, de: `Hofladen ${village}` });
  hofladen.push({ key: `pickup.${key}.directions`, en: `In the yard behind the church in ${village}. The green gate is open.`, de: `Im Hof hinter der Kirche in ${village}. Das grüne Tor ist offen.` });
  hofladen.push({ key: `pickup.${key}.full`, en: `${village} is full this Saturday. Choose another place.`, de: `${village} ist diesen Samstag voll. Such dir einen anderen Ort aus.` });
  hofladen.push({ key: `pickup.${key}.today`, en: `Your box is waiting in ${village} until 1 pm.`, de: `Deine Kiste wartet in ${village} bis 13 Uhr.` });
}

/** A log book for hikers. Everything is translated and checked. */
export const gipfelbuch = parse(`
  log.title = Your summits || Deine Gipfel
  log.count #count = {count, plural, one {# summit this year} other {# summits this year}} || {count, plural, one {# Gipfel heuer} other {# Gipfel heuer}}
  log.empty.title = The book is still blank || Das Buch ist noch leer
  log.empty.body = Sign it at the next cross. || Trag dich beim nächsten Kreuz ein.
  log.empty.action = Find a tour || Tour suchen
  log.sign.title = You made it! || Oben!
  log.sign.body = {{ summit }}, {{ height }} metres. Leave a line for those who come after you. || {{ summit }}, {{ height }} Meter. Schreib ein paar Worte für die Nächsten.
  log.sign.placeholder = Clear view, cold hands || Klare Sicht, kalte Finger
  log.sign.action = Sign the book || Ins Buch eintragen
  log.sign.done = Signed. Get down safely. || Eingetragen. Komm gut runter.
  tours.title = Where to today? || Wohin heute?
  tours.near = Near {{ place }} || Rund um {{ place }}
  tours.duration = {{ hours }} hours up and down || {{ hours }} Stunden rauf und runter
  tours.height = {{ height }} metres of climbing || {{ height }} Höhenmeter
  tours.difficulty.easy = Easy || Leicht
  tours.difficulty.medium = Takes some breath || Geht in die Wadeln
  tours.difficulty.hard = Only with experience || Nur mit Erfahrung
  tours.save = Remember || Merken
  tours.start = Start the tour || Los geht's
  tours.warning.title = Snow above {{ height }} metres || Schnee ab {{ height }} Metern
  tours.warning.body = Take grips, or pick another tour. || Nimm Grödel mit oder such dir eine andere Tour.
  huts.title = Huts || Hütten
  huts.open = Open until {{ date }} || Offen bis {{ date }}
  huts.beds #count = {count, plural, =0 {No beds left} one {# bed left} other {# beds left}} || {count, plural, =0 {Kein Bett mehr frei} one {Noch # Bett frei} other {Noch # Betten frei}}
  huts.reserve = Reserve || Reservieren
  huts.soup = Soup until {{ time }} || Suppe bis {{ time }}
  friends.title = On the mountain with || Mit am Berg
  friends.invite = Bring someone along || Nimm wen mit
  friends.joined = {{ name }} is coming along || {{ name }} kommt mit
  friends.sos.title = {{ name }} has not checked in || {{ name }} hat sich nicht gemeldet
  friends.sos.body = Last seen at {{ time }} near {{ place }}. || Zuletzt um {{ time }} bei {{ place }}.
  friends.sos.action = Call mountain rescue (140) || Bergrettung rufen (140)
  settings.title = Settings || Einstellungen
  settings.units = Metres and kilometres || Meter und Kilometer
  settings.offline.title = Maps for when there is no signal || Karten fürs Funkloch
  settings.offline.body = {{ size }} for {{ region }} || {{ size }} für {{ region }}
  settings.offline.action = Download || Herunterladen
  settings.battery = Save battery on long tours || Akku sparen auf langen Touren
`);

/** A bicycle repair shop. AI was unreachable while it was translating this one. */
export const werkstatt = parse(`
  booking.title = Bring your bike in || Bring dein Rad vorbei
  booking.problem.label = What is wrong? || Was hat's?
  booking.problem.placeholder = It clicks when I pedal uphill || Es knackt beim Bergauffahren
  booking.date.label = When does it suit you? || Wann passt es dir?
  booking.date.full = We are full on {{ date }}. || Am {{ date }} sind wir voll.
  booking.submit = Book || Termin ausmachen || Buch
  booking.done.title = See you on {{ date }} || Bis {{ date }}
  booking.done.body = Bring the key for the lock, too. || Nimm den Schlüssel fürs Schloss auch mit.
  booking.done.action = Add to calendar || In den Kalender
  booking.cancel = Cancel appointment || Termin absagen
  repair.title = Your repair || Deine Reparatur
  repair.status.waiting = In the queue || In der Warteschlange
  repair.status.stand = On the stand || Am Montageständer
  repair.status.parts = Waiting for a part || Wartet auf ein Ersatzteil
  repair.status.done = Ready || Fertig || Bereit
  repair.position #count = {count, plural, one {# bike before yours} other {# bikes before yours}} || {count, plural, one {Noch # Rad vor deinem} other {Noch # Räder vor deinem}}
  repair.quote.title = This will cost {{ amount }} || Das kostet {{ amount }}
  repair.quote.body = {{ mechanic }} found {{ problem }}. We start when you say yes. || {{ mechanic }} hat {{ problem }} gefunden. Wir legen los, wenn du ja sagst.
  repair.quote.accept = Go ahead || Macht das
  repair.quote.decline = Leave it || Lasst es
  repair.ready.title = Your bike is ready || Dein Rad ist fertig
  repair.ready.body = Come by until {{ time }}. || Komm bis {{ time }} vorbei.
  repair.pickup.late = We keep it for two weeks. || Wir heben es zwei Wochen auf.
  invoice.title = Invoice || Rechnung
  invoice.labour = Labour, {{ hours }} hours || Arbeitszeit, {{ hours }} Stunden
  invoice.parts = Parts || Ersatzteile
  invoice.total = Total || Summe
  invoice.pay = Pay {{ amount }} || {{ amount }} zahlen
  invoice.paid = Paid. Have a good ride. || Bezahlt. Gute Fahrt.
  invoice.bonus = Repair bonus: {{ amount }} off || Reparaturbonus: {{ amount }} weniger
  shop.title = Parts and lights || Teile und Licht
  shop.fit.title = Does it fit? || Passt das?
  shop.fit.body = Tell us the wheel size, it is written on the tyre. || Sag uns die Radgröße, sie steht am Reifen.
  shop.stock #count = {count, plural, =0 {Out of stock} one {# in the shop} other {# in the shop}} || {count, plural, =0 {Nicht lagernd} one {# lagernd} other {# lagernd}}
  shop.order = Order for me || Für mich bestellen
  tips.title = While you wait || Während du wartest
  tips.chain.title = Oil the chain || Kette ölen
  tips.chain.body = One drop per link, then wipe it. || Ein Tropfen pro Glied, dann abwischen.
  tips.tyres.title = Pump the tyres || Reifen aufpumpen
  tips.tyres.body = Once a month, more in winter. || Einmal im Monat, im Winter öfter.
  tips.brakes.title = Listen to the brakes || Auf die Bremsen hören
  tips.brakes.body = If they squeal, come by. || Wenn sie quietschen, komm vorbei.
  errors.offline.title = No connection || Keine Verbindung
  errors.offline.body = We will send it as soon as you are back online. || Wir schicken es ab, sobald du wieder online bist.
  errors.upload.title = The photo is too large || Das Foto ist zu groß
  errors.upload.body = Up to {{ size }} works. || Bis {{ size }} geht's.
  errors.upload.action = Choose another || Anderes nehmen
`);

/** Not connected yet: the repository a new user picks. */
export const kellerkino = parse(`
  night.title = Film night at {{ host }} || Filmabend bei {{ host }}
  night.when = {{ day }}, doors at {{ time }} || {{ day }}, Einlass um {{ time }}
  night.seats.free = Seats left on the sofa || Noch Platz am Sofa
  night.seats.full = Bring your own chair || Nimm dir einen Sessel mit
  night.join = I am in || Bin dabei
  night.leave = Cannot make it || Geht sich nicht aus
  night.create.title = Invite people || Leute einladen
  night.create.body = They can vote for the film until the evening before. || Bis zum Vorabend können alle über den Film abstimmen.
  night.create.action = Send invitation || Einladung schicken
  vote.title = What shall we watch? || Was schauen wir?
  vote.add = Suggest a film || Film vorschlagen
  vote.cast = Vote || Abstimmen || Stimme
  vote.closed = Voting is closed. It will be {{ film }}. || Abstimmung vorbei. Es wird {{ film }}.
  snacks.title = Who brings what? || Wer bringt was?
  snacks.take = I will bring it || Bring ich mit
  snacks.missing = Nobody is bringing drinks yet. || Getränke bringt noch niemand.
  history.title = Seen || Gesehen
  history.rate = How was it? || Wie war's?
  history.empty = You have not watched anything together yet. || Ihr habt noch nichts zusammen geschaut.
  settings.title = Settings || Einstellungen
  settings.quiet.title = Quiet hours || Ruhezeiten
  settings.quiet.body = No messages between {{ from }} and {{ to }}. || Keine Nachrichten zwischen {{ from }} und {{ to }}.
  errors.trailer = The trailer cannot be played here. || Der Trailer lässt sich hier nicht abspielen.
  errors.offline = No connection. We keep your vote. || Keine Verbindung. Wir merken uns deine Stimme.
`);
