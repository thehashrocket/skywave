/**
 * Coast stations and coastguards in EiBi's schedule, by name: the stations that
 * talk to ships. EiBi has no field for it, and many read like a broadcaster
 * ("Las Palmas Radio"). signal-kind.ts marks them utility and station-search.ts
 * tunes them in USB. No imports, so either can load first.
 *
 * Matched on the folded name (station-search.ts `fold`), by call sign, then
 * place. Add a name here when a season brings one in.
 */
export const COAST_STATIONS = new RegExp(
  [
    "\\b(coastguard|coastgd)\\b",
    "^(cba|cbm|cbp|cbv|eao|gbz|jfe|kfs|klb|kln|kph|lzw|osu|svo|tah|vaj|vcf|vco|vcp|vcs|vff|vmc|vmw|voj|vok|wlo|xsg|xsq|xsv|zbm|zlm|zsc)\\b",
    "^(arrecife|bjornoya|cabo de gata|cabo la nao|coruna|las palmas|lyngby|olimpia|reykjavik|stockholm|valencia|valentia) radio\\b",
    "^(cross|romaradio|telenor kystradio)\\b",
    "^(ben thuy|ca mau|can tho|da nang|hai phong|ho chi minh city|hon gai|hue|kien giang|mong cai|nha trang|phan rang|phan tiet|phu yen|quy nhon|vung tau) r(adio|\\.)",
    "^duyen hai information\\b",
  ].join("|"),
);

/**
 * The marine bands ITU-R M.1173 covers, 1606.5 to 27,500 kHz: "Coast and ship
 * stations shall use only the upper sideband."
 */
export const COAST_USB_KHZ = { startKhz: 1606.5, endKhz: 27_500 };
