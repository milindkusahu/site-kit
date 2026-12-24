// The audit's English word lists, for a site or page in another language. English needs no entry: its lists are where
// they are used. A language without an entry is read with the English lists only, as before 3.7.0.
//   stop: words a question, title or query shares with any other page, so they say nothing about its topic
//   filler: words a searcher adds to a query that a page need not repeat
//   direction: the words between "cm" and "inci" in "cm ke inci"
//   blocks: headings per block kind (blocks.mjs), beside the English ones
const words = (text) => new Set(text.split(" "));

const LANGUAGES = {
  id: {
    stop: words("ada adalah agar akan anda apa apakah atau bagaimana bagi bisa cara dalam dan dapat dari dengan di harus ini itu jadi juga kamu kapan karena ke kenapa kita mana mengapa menjadi oleh pada saat sebuah secara seperti supaya untuk yang"),
    filler: words("gratis terbaik salin tempel unduh pakai gunakan menggunakan situs web halaman lewat"),
    direction: words("ke menjadi jadi"),
    blocks: {
      faq: /\b(pertanyaan (yang )?(paling )?(sering|umum)|(sering|kerap) (ditanyakan|ditanya|diajukan)|tanya jawab)\b/i,
      steps: /(?<!\bdengan )\bcara (?!kerja\b)|\blangkah\b/i,
      comparison: /\b(perbandingan|dibandingkan|perbedaan|beda|bedanya)\b/i,
      examples: /\b(contoh|kegunaan|di mana (bisa|dapat|anda))\b/i,
      definition: /^(apa (itu|yang dimaksud|arti)|pengertian|definisi)\b/i,
    },
  },
};
const NONE = { stop: new Set(), filler: new Set(), direction: new Set(), blocks: {} };

/** The lists for a language tag: "id", "id-ID" and langOf()'s "id-Latn" are one language. */
export function languageWords(tag) {
  return LANGUAGES[String(tag ?? "").split("-")[0].toLowerCase()] ?? NONE;
}
