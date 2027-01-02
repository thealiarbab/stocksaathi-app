// Shares and ETFs that trade under a new name on the exchange. The list is
// written every evening from NSE's own (it only grows), so an old link, an old
// word in the search and Saathi all find the share. The holdings side is
// public.symbol_changes in the database (migration 2026-12-28h).
// { old name: [new name, first day, name of the company until then] }. The last one
// only where the company changed its name too: "Gujarat Gas" finds Gujarat Energy.
// <names> written by scripts/sync_share_events.py --names
export const NEW_NAMES = {
  "AARVEEDEN": ["VGL", "2025-10-13", "Aarvee Denims & Exports Limited"],
  "ABCOTS": ["ABCIND", "2026-11-02", "A B Cotspin India Limited"],
  "ADORWELD": ["ADOR", "2025-04-11"],
  "AHL": ["AFSL", "2025-04-01", "Abans Holdings Limited"],
  "AKZOINDIA": ["JSWDULUX", "2026-04-15", "Akzo Nobel India Limited"],
  "AMBEY": ["DHANSA", "2026-06-01", "Ambey Laboratories Limited"],
  "AMIORG": ["ACUTAAS", "2025-06-02", "Ami Organics Limited"],
  "AMIRCHAND": ["AEROPLANE", "2026-07-20"],
  "AMJUMBO": ["PARAMPARA", "2026-01-23"],
  "ARISINFRA": ["ARIS", "2026-02-09"],
  "ASHIKA": ["ASHIKAG", "2026-07-27", "Ashika Credit Capital Limited"],
  "ASLIND": ["AVATAR", "2026-04-24"],
  "ATFL": ["SUNDROP", "2025-03-28", "Agro Tech Foods Limited"],
  "AURDIS": ["ALCODIS", "2025-11-18", "Aurangabad Distillery Limited"],
  "AXISBNKETF": ["BNKETFAXIS", "2026-07-03"],
  "AXISCETF": ["CONSUMAXIS", "2026-07-03"],
  "AXISGOLD": ["GOLDAXIS", "2026-07-03"],
  "AXISHCETF": ["HEALTHAXIS", "2026-07-03"],
  "AXISILVER": ["SILVERAXIS", "2026-07-03"],
  "AXISNIFTY": ["NIFTYAXIS", "2026-07-03"],
  "AXISTECETF": ["ITAXIS", "2026-07-03"],
  "AXISVALUE": ["VALUEAXIS", "2026-07-03"],
  "AXSENSEX": ["SENSEXAXIS", "2026-07-03"],
  "BANKETFADD": ["BANKADD", "2025-12-15"],
  "BARBEQUE": ["UFBL", "2025-10-13", "Barbeque-Nation Hospitality Limited"],
  "BINANIIND": ["BILVYAPAR", "2025-07-14", "Binani Industries Limited"],
  "CAREERP": ["CPCAP", "2025-03-20", "Career Point Limited"],
  "CHEMBONDIN": ["CHEMBONDCH", "2025-07-21"],
  "CREATIVE": ["CNL", "2025-12-10"],
  "EMAIN": ["EMAPARTNER", "2025-03-11"],
  "EXCEL": ["LANDSMILL", "2026-04-02", "Excel Realty N Infra Limited"],
  "GANESHHOUC": ["GANESHHOU", "2025-09-15", "Ganesh Housing Corporation Limited"],
  "GEPIL": ["GVPIL", "2025-08-28"],
  "GFSTEELS": ["TIKONA", "2026-10-15", "Grand Foundry Limited"],
  "GLS": ["ALIVUS", "2025-01-20", "Glenmark Life Sciences Limited"],
  "GOLDETFADD": ["GOLDADD", "2025-12-15"],
  "GOLDSHARE": ["GOLDBETA", "2025-12-24"],
  "GUJGASLTD": ["GUJENERGY", "2026-07-01", "Gujarat Gas Limited"],
  "HEG": ["HEGAM", "2026-09-22", "HEG Limited"],
  "HEUBACHIND": ["SUDARCOLOR", "2026-01-20", "Heubach Colorants India Limited"],
  "HIL": ["BIRLANU", "2025-04-09", "HIL Limited"],
  "HOVS": ["HGM", "2025-09-03", "HOV Services Limited"],
  "ICICIPRULI": ["ICICILIFE", "2026-10-23", "ICICI Prudential Life Insurance Company Limited"],
  "INDOSOLAR": ["WAAREEINDO", "2025-06-17"],
  "INFIBEAM": ["CCAVENUE", "2026-02-03", "Infibeam Avenues Limited"],
  "ITDCEM": ["CEMPRO", "2025-09-17", "ITD Cementation India Limited"],
  "ITETFADD": ["ITADD", "2025-12-15"],
  "JACPL": ["JUBLCPL", "2025-07-03"],
  "JCHAC": ["BOSCH-HCIL", "2025-12-24", "Johnson Controls-Hitachi Air Conditioning India Limited"],
  "KAVVERITEL": ["KAVDEFENCE", "2025-06-23", "Kavveri Telecom Products Limited"],
  "KBCGLOBAL": ["DHARAN", "2025-06-26", "KBC Global Limited"],
  "KEL": ["VISDEM", "2026-08-06", "Kundan Edifice Limited"],
  "LAL": ["MONTEIL", "2026-11-27", "Lorenzini Apparels Limited"],
  "LAWSIKHO": ["ADDICTIVE", "2025-12-17"],
  "LEAP": ["LEAPIND", "2026-08-21"],
  "LTIM": ["LTM", "2026-02-27", "LTIMindtree Limited"],
  "LYPSAGEMS": ["AURUS", "2026-07-14", "Lypsa Gems & Jewellery Limited"],
  "MAHSCOOTER": ["BAJAJNIV", "2026-12-08", "Maharashtra Scooters Limited"],
  "MANBRO": ["KDGREEN", "2026-09-03"],
  "MEGASOFT": ["SIGMAADV", "2026-02-09", "Megasoft Limited"],
  "MIRCELECTR": ["ONIDA", "2026-06-19", "MIRC Electronics Limited"],
  "MOM100": ["MOMID100", "2026-12-16"],
  "MOM50": ["MONIFTY", "2026-12-16"],
  "MRO-TEK": ["UMIYA-MRO", "2025-04-15"],
  "NIF10GETF": ["GILT10BETA", "2025-12-24"],
  "NIF5GETF": ["GILT5BETA", "2025-12-24"],
  "NIFITETF": ["ITBETA", "2025-12-24"],
  "NIFMID150": ["MIDCAPBETA", "2025-12-24"],
  "NIFTY50ADD": ["NIFTYADD", "2025-12-15"],
  "NOVARTIND": ["EVONILE", "2026-11-04", "Novartis India Limited"],
  "NTL": ["NEUEON", "2025-12-22", "Neueon Towers Limited"],
  "QUALITY": ["QUALITY30", "2025-07-18"],
  "RENOL": ["RNPL", "2025-08-06"],
  "ROML": ["RAJCC", "2026-12-07", "Raj Oil Mills Limited"],
  "RRL": ["RAYMONDREL", "2025-06-27"],
  "SABTNL": ["AQYLON", "2026-02-11", "Sri Adhikari Brothers Television Network Limited"],
  "SAH": ["AERONEU", "2025-08-22", "Sah Polymers Limited"],
  "SANGINITA": ["AGASTYAEN", "2026-09-25", "Sanginita Chemicals Limited"],
  "SASTASUNDR": ["HEALTHX", "2026-04-30", "Sastasundar Ventures Limited"],
  "SATINDLTD": ["AEROENTER", "2025-06-25", "SAT Industries Limited"],
  "SBIBPB": ["SBIPSUBNK", "2026-10-30"],
  "SBIETFCON": ["SBICONS", "2026-10-30"],
  "SBIETFIT": ["SBIIT", "2026-10-30"],
  "SBIETFPB": ["SBIPVTBNK", "2026-10-30"],
  "SBIETFQLTY": ["SBIQUALITY", "2026-10-30"],
  "SBINEQWETF": ["SBIEQLWT50", "2026-10-30"],
  "SBINMID150": ["SBIMID150", "2026-10-30"],
  "SELAN": ["ANTELOPUS", "2025-09-22", "Selan Exploration Technology Limited"],
  "SEQUENT": ["VIYASH", "2026-01-23", "Sequent Scientific Limited"],
  "SETF10GILT": ["SBI10YGILT", "2026-10-30"],
  "SETFNN50": ["SBINEXT50", "2026-10-30"],
  "SGLTL": ["SETL", "2026-01-19", "Standard Glass Lining Technology Limited"],
  "SHUKRAPHAR": ["SHUKRAMED", "2026-11-20", "Shukra Pharmaceuticals Limited"],
  "SILLYMONKS": ["CRESTO", "2026-09-10", "Silly Monks Entertainment Limited"],
  "SILVERETF": ["SILVERBETA", "2025-12-24"],
  "SILVRETF": ["SILVERAG", "2025-09-15"],
  "SMLISUZU": ["SMLMAH", "2025-11-10", "SML Isuzu Limited"],
  "SMSLIFE": ["HALEOSLABS", "2025-11-26", "SMS Lifesciences India Limited"],
  "SPENTEX": ["CLCIND", "2026-01-01", "Spentex Industries Limited"],
  "SUNDARMHLD": ["TSFINV", "2025-10-16", "Sundaram Finance Holdings Limited"],
  "SURANI": ["SINGLON", "2026-12-11", "Surani Steel Tubes Limited"],
  "SUVENPHAR": ["COHANCE", "2025-05-19", "Suven Pharmaceuticals Limited"],
  "SWANENERGY": ["SWANCORP", "2025-09-04", "Swan Energy Limited"],
  "TAJGVK": ["KRISHNAGVK", "2026-12-17", "Taj GVK Hotels & Resorts Limited"],
  "TATAMOTORS": ["TMPV", "2025-10-24"],
  "TCIEXP": ["TCIEXG", "2026-12-30"],
  "TCLCONS": ["TICL", "2025-02-07", "Tantia Constructions Limited"],
  "TIMESGTY": ["TEAMGTY", "2025-08-13", "Times Guaranty Limited"],
  "UMIYA-MRO": ["MROTEK", "2026-11-26", "UMIYA BUILDCON LIMITED"],
  "URAVI": ["URAVIDEF", "2025-01-16"],
  "UTIBANKETF": ["BANKBETA", "2025-12-24"],
  "UTINEXT50": ["NEXT50BETA", "2025-12-24"],
  "UTINIFTETF": ["NIFTYBETA", "2025-12-24"],
  "UTISENSETF": ["SENSEXBETA", "2025-12-24"],
  "UTISXN50": ["SNXT50BETA", "2025-12-24"],
  "VERITASFI": ["VERITASFIN", "2026-12-15"],
  "VIRAT": ["BRAHMVIRAT", "2026-11-19", "Virat Industries Limited"],
  "VISASTEEL": ["VISACHROME", "2026-05-20", "Visa Steel Limited"],
  "WORTH": ["WORTHPERI", "2025-10-10"],
  "YAARI": ["IBULLSLTD", "2025-11-10", "Yaari Digital Integrated Services Limited"],
  "ZOMATO": ["ETERNAL", "2025-04-09", "Zomato Limited"],
};
// </names>

// Not in NSE's list. Both names have the same ISIN, and the first day under the
// new name goes on from the last close of the old one.
const BY_HAND = {
  "SETFGOLD": ["SBIGOLD", "2026-10-30"],
  "SETFNIF50": ["SBINIFTY50", "2026-10-30"],
  "SETFNIFBK": ["SBIBANKNIF", "2026-10-30"],
};
const ALL = { ...BY_HAND, ...NEW_NAMES };
/** Every old name on file, for the search. */
export const oldNames = () => Object.keys(ALL);

/** What the company was called under this old name, or "". */
export const oldCompany = (symbol) => (Object.hasOwn(ALL, symbol) && ALL[symbol][2]) || "";

/** What this share is called now: { symbol, day: since when }, or null when it
 *  kept its name. A change counts from 08:50 of its day, as in the database. */
export function newName(symbol, now = Date.now(), names = ALL) {
  let at = symbol, day = "";
  const seen = new Set();
  while (at && Object.hasOwn(names, at) && !seen.has(at) && now >= Date.parse(`${names[at][1]}T08:50:00+05:30`)) {
    if (names[at][0] === symbol) break;      // back at the first name: a mistake in the list
    seen.add(at);
    [at, day] = names[at];
  }
  return day ? { symbol: at, day } : null;
}

/** For the page of a share that is still held under its old name. */
export function renamedWords(symbol, now = Date.now()) {
  const next = newName(symbol, now);
  if (!next) return "";
  const day = new Date(`${next.day}T12:00:00+05:30`).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" });
  return `${symbol} has a new name on the exchange since ${day}: ${next.symbol}. Your shares move there by themselves.`;
}
