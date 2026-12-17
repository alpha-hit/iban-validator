// Fastest Bulk IBAN Checksum Validator in Node (make.fun entry).
//
// Three original approaches were drafted in-session; only the sharpest ships:
//  1. Split lines, regex each, BigInt the rearranged number, % 97n.
//     Rejected: allocates a string, a match and a BigInt per line.
//  2. Slice 7-digit chunks off a rearranged string, Number() each chunk.
//     Rejected: still builds the rearranged string and slices per line.
//  3. CHOSEN: one pass over the raw input Buffer, byte by byte. Spaces are
//     skipped and a-z folded to A-Z in registers (b | 32), never in a new
//     string. The ISO 13616 rearrangement (first 4 chars moved to the end)
//     is never materialised either: the suffix (chars 4..end) is folded
//     into a running mod-97 accumulator as it is scanned, and the 4-char
//     prefix LLDD expands to exactly 6 digits, so the whole number is
//     suffix * 10^6 + prefix, and 10^6 mod 97 = 27. One multiply at line
//     end replaces the rotation. Letters expand to two digits (A=10..Z=35)
//     via acc*100+value, digits via acc*10+value, with the % 97 deferred
//     for 6 suffix characters (at most 12 expanded digits, so acc stays
//     far below 2^53 and every step is exact). A line that is already
//     certainly INVALID (bad character, letter in the check-digit slots,
//     or a 35th normalised character) is skipped with Buffer.indexOf, a
//     native memchr, straight to its newline: its country code is already
//     decided by then. Output bytes are written into one preallocated
//     Buffer, grown only for empty-line-heavy input. fs comes from
//     process.getBuiltinModule, skipping the ESM import machinery.
//
// Spec (brief + make.fun rules): main.ts, read the one /input/<id>.in
// (MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR honoured), write /output/<id>.out,
// one answer per input line including empty lines. Strip spaces, uppercase;
// CC is the first two normalised characters when both are A-Z, else XX.
// Valid iff normalised length is 15..34, shape is LLDD followed by
// alphanumerics, and the rearranged mod-97 is 1. No country table: XX can
// be VALID and check digits 00/01/99 can pass. With no .in file present
// (local sample check only; graded stdin is closed) it reads stdin and
// writes stdout instead.

const fs = process.getBuiltinModule('node:fs');

function solve(buf) {
  const n = buf.length;
  let cap = (n >> 1) + 1024;
  let out = Buffer.allocUnsafe(cap);
  let o = 0;

  // Per-line state, reset at every newline.
  let len = 0;  // normalised characters seen on this line
  let c0 = 0;   // first normalised byte (upper-cased if a letter)
  let c1 = 0;   // second normalised byte
  let l1 = 0;   // value 10..35 of first letter
  let l2 = 0;   // value 10..35 of second letter
  let dd = 0;   // check digits as a number 0..99
  let acc = 0;  // suffix mod-97 accumulator (deferred reduction)
  let left = 6; // suffix characters before the next % 97

  for (let i = 0; i < n; i++) {
    const b = buf[i];
    if (b === 10) { // LF: finalise this line
      if (o + 11 > cap) {
        const bigger = Buffer.allocUnsafe(cap * 2 + 1024);
        out.copy(bigger, 0, 0, o);
        out = bigger;
        cap = bigger.length;
      }
      const ccOk = c0 >= 65 && c0 <= 90 && c1 >= 65 && c1 <= 90;
      out[o++] = ccOk ? c0 : 88; // 'X'
      out[o++] = ccOk ? c1 : 88;
      out[o++] = 32; // space
      let valid = false;
      if (ccOk && len >= 15 && len <= 34) {
        const prefix = (l1 * 100 + l2) * 100 + dd;
        valid = ((acc % 97) * 27 + prefix) % 97 === 1;
      }
      if (valid) {
        out[o++] = 86; out[o++] = 65; out[o++] = 76; out[o++] = 73; out[o++] = 68; // VALID
      } else {
        out[o++] = 73; out[o++] = 78; out[o++] = 86; out[o++] = 65;
        out[o++] = 76; out[o++] = 73; out[o++] = 68; // INVALID
      }
      out[o++] = 10;
      len = 0; c0 = 0; c1 = 0; l1 = 0; l2 = 0; dd = 0; acc = 0; left = 6;
      continue;
    }
    if (b === 32 || b === 13) continue; // strip spaces (CR tolerated locally; tests have none)

    const pos = len++;
    if (pos >= 4 && pos < 34) {
      // Hot path: a suffix character, digit or letter.
      if (b >= 48 && b <= 57) {
        acc = acc * 10 + (b - 48);
      } else {
        const t = b | 32; // folds A-Z and a-z alike onto a-z
        if (t >= 97 && t <= 122) {
          acc = acc * 100 + (t - 87); // a=10 .. z=35
        } else {
          // Certainly INVALID: skip natively to the newline. The country
          // code is already fixed by the first two normalised bytes.
          const j = buf.indexOf(10, i);
          len = 0; acc = 0; left = 6; l1 = 0; l2 = 0; dd = 0;
          if (j === -1) break; // no trailing LF: the EOF emit answers it
          i = j - 1; // loop increment lands on the LF, which emits + resets
          continue;
        }
      }
      if (--left === 0) { acc %= 97; left = 6; }
      continue;
    }
    if (pos >= 34) { // 35th normalised character: too long, certainly INVALID
      const j = buf.indexOf(10, i);
      len = 0; acc = 0; left = 6; l1 = 0; l2 = 0; dd = 0;
      if (j === -1) break;
      i = j - 1;
      continue;
    }

    // Prefix positions 0..3: two letters, then two check digits.
    const t = b | 32;
    const isLetter = t >= 97 && t <= 122;
    const isDigit = b >= 48 && b <= 57;
    if (pos === 0) c0 = isLetter ? t - 32 : b;
    else if (pos === 1) c1 = isLetter ? t - 32 : b;
    if ((pos < 2 && !isLetter) || (pos >= 2 && !isDigit)) {
      const j = buf.indexOf(10, i);
      len = 0; acc = 0; left = 6; l1 = 0; l2 = 0; dd = 0;
      if (j === -1) break;
      i = j - 1;
      continue;
    }
    if (pos === 0) l1 = t - 87;
    else if (pos === 1) l2 = t - 87;
    else if (pos === 2) dd = (b - 48) * 10;
    else dd += b - 48;
  }

  // Input with no trailing LF: the last partial line still gets an answer.
  // (Graded input always ends with LF; an empty file has no lines at all.)
  if (n > 0 && buf[n - 1] !== 10) {
    if (o + 11 > cap) {
      const bigger = Buffer.allocUnsafe(cap + 1024);
      out.copy(bigger, 0, 0, o);
      out = bigger;
      cap = bigger.length;
    }
    const ccOk = c0 >= 65 && c0 <= 90 && c1 >= 65 && c1 <= 90;
    out[o++] = ccOk ? c0 : 88;
    out[o++] = ccOk ? c1 : 88;
    out[o++] = 32;
    let valid = false;
    if (ccOk && len >= 15 && len <= 34) {
      const prefix = (l1 * 100 + l2) * 100 + dd;
      valid = ((acc % 97) * 27 + prefix) % 97 === 1;
    }
    if (valid) {
      out[o++] = 86; out[o++] = 65; out[o++] = 76; out[o++] = 73; out[o++] = 68;
    } else {
      out[o++] = 73; out[o++] = 78; out[o++] = 86; out[o++] = 65;
      out[o++] = 76; out[o++] = 73; out[o++] = 68;
    }
    out[o++] = 10;
  }

  return out.subarray(0, o);
}

const inDir = process.env.MAKEFUN_INPUT_DIR || '/input';
const outDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';

let names = null;
try {
  names = fs.readdirSync(inDir).filter((name) => name.endsWith('.in'));
} catch {
  names = null;
}

if (names && names.length > 0) {
  for (const name of names) {
    const answer = solve(fs.readFileSync(inDir + '/' + name));
    fs.writeFileSync(outDir + '/' + name.slice(0, -3) + '.out', answer);
  }
} else {
  // Local sample mode only: graded runs always provide /input/<id>.in.
  fs.writeFileSync(1, solve(fs.readFileSync(0)));
}
