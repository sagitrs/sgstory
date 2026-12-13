import { absoluteArtUrl } from './asset-url.js';

// Normalized landmarks are shared with the effects layer. No runtime ledger read.
function asset(key, w, h, aim, contact) {
  return [key, Object.freeze({
    src: absoluteArtUrl(`./assets/art/pantheon/${key}.webp`),
    w, h, aim: Object.freeze(aim), contact: Object.freeze(contact),
  })];
}

export const PANTHEON_ART = Object.freeze(Object.fromEntries([
  asset('table-backdrop', 720, 1280, [0.245, 0.294], [0.5, 0.302]),
  asset('keeper-calm', 640, 512, [0.49913887157107234, 0.3083048554045512], [0.6875, 0.921875]),
  asset('keeper-flushed', 640, 512, [0.49865860849056604, 0.3083048554045512], [0.6875, 0.921875]),
  asset('keeper-reeling', 640, 512, [0.5370589565741858, 0.3044404335885486], [0.625, 0.935546875]),
  asset('keeper-ko', 640, 512, [0.567651397515528, 0.5680717572773972], [0.6875, 0.921875]),
  asset('brew-hermes', 320, 384, [0.4994767441860465, 0.15990691489361702], [0.4994767441860465, 0.890625]),
  asset('brew-hecate', 320, 384, [0.4988244514106583, 0.21080801104972377], [0.4988244514106583, 0.890625]),
  asset('brew-dionysus', 320, 384, [0.5, 0.3126126126126126], [0.5, 0.890625]),
  asset('brew-ares', 320, 384, [0.4997727272727273, 0.21409893689986284], [0.4997727272727273, 0.890625]),
  asset('brew-heracles', 320, 384, [0.5007125407166123, 0.21836153314917128], [0.5007125407166123, 0.890625]),
  asset('brew-zeus', 320, 384, [0.5006567551963048, 0.1941225165562914], [0.5006567551963048, 0.890625]),
  asset('brew-cupid', 320, 384, [0.49911028119507905, 0.266961396208969], [0.49911028119507905, 0.890625]),
  asset('cup-cloche', 384, 384, [0.5, 0.10776672604908948], [0.5, 0.890625]),
  asset('cup-smashed', 448, 320, [0.49444709778185375, 0.636953339465449], [0.45982142857142855, 0.909375]),
  asset('tarot-hermes', 256, 384, [.5, .4375], [.5, .96875]),
  asset('tarot-hecate', 256, 384, [.5, .4375], [.5, .96875]),
  asset('tarot-dionysus', 256, 384, [.5, .4375], [.5, .96875]),
  asset('tarot-ares', 256, 384, [.5, .4375], [.5, .96875]),
  asset('tarot-heracles', 256, 384, [.5, .4375], [.5, .96875]),
  asset('tarot-zeus', 256, 384, [.5, .4375], [.5, .96875]),
  asset('tarot-cupid', 256, 384, [.5, .4375], [.5, .96875]),
  asset('tarot-back', 256, 384, [.5, .4375], [.5, .96875]),
]));

export function keeperPose(k) {
  return k >= 15 ? 'ko' : k >= 10 ? 'reeling' : k >= 5 ? 'flushed' : 'calm';
}

export function drunkTier(p, m) {
  if (m <= 0) return 0;
  return 100 * p >= 85 * m ? 3 : 100 * p >= 66 * m ? 2 : 100 * p >= 36 * m ? 1 : 0;
}

const backdrop = `
  <path fill="#15141a" d="M0 0H720V1280H0Z"/>
  <path fill="#26343d" stroke="#534747" stroke-width="58" d="M-35 330C10 -80 705 -80 755 330"/>
  <path fill="none" stroke="#95603c" stroke-width="17" d="M0 32H114Q170 32 170 91V140M720 70H633Q556 70 556 150V320M720 103H650Q590 103 590 166V310"/>
  <path stroke="#15141a" stroke-width="13" stroke-dasharray="15 5" d="M240 0V160M486 0V115"/>
  <path fill="#8c3721" stroke="#17151a" stroke-width="32" d="M42 320V210A88 88 0 0 1 218 210V320Z"/>
  <path fill="#ea762c" d="M62 308Q42 257 105 212L100 245Q138 211 130 160Q216 239 191 308Z"/>
  <path fill="#ffd48a" d="M91 308Q82 283 133 224L140 270L161 250L174 308ZM610 292Q594 282 613 254Q629 287 610 292M659 305Q644 292 662 271Q676 299 659 305"/>
  <path stroke="#d69b5d" stroke-width="24" d="M611 292V334M660 305V334"/>
  <path fill="#492719" stroke="#95603c" stroke-width="14" d="M-10 333H730V1126H-10Z"/>
  <path stroke="#29181a" stroke-width="8" d="M114 340L-30 1120M271 340L220 1120M449 340L500 1120M606 340L750 1120"/>
  <path fill="none" stroke="#79432a" stroke-width="4" d="M90 366L35 673M194 350Q202 560 145 734T103 1089M320 371Q305 578 337 745T308 1090M546 365Q528 530 605 908L617 1094M628 358L712 750"/>
  <path fill="#301c19" stroke="#905839" stroke-width="8" d="M-5 1144H725V1204H-5Z"/>
  <path stroke="#c18c51" stroke-width="14" stroke-linecap="round" stroke-dasharray="1 116" d="M10 1174H718"/>`;

function keeper(pose) {
  const down = pose === 'ko', dizzy = pose === 'reeling', toast = pose === 'flushed';
  const tilt = down ? 'translate(320 312) rotate(69) scale(.86) translate(-320 -164)' :
    dizzy ? 'rotate(13 320 164)' : toast ? 'translate(0 7)' : '';
  const skin = dizzy ? '#bd5340' : toast ? '#db7751' : '#ca885e';
  const arms = toast ? `
    <path fill="#818384" d="M49 221H163V357H49ZM163 246H197V321H163V305H181V262H163Z"/>
    <path stroke="#eee2c7" stroke-width="12" d="M49 226H163"/>
    <path fill="#ce8059" d="M88 469Q17 445 41 306Q58 268 122 287V347L103 358L198 423Z"/>
    <path fill="none" d="M56 305H120M55 326H119"/>` : `
    <path fill="#b86b46" d="M51 423Q50 369 117 361L403 395Q466 372 506 441L486 469L97 478Q45 473 51 423Z"/>
    <path fill="none" d="M434 413L473 463M458 403L494 450"/>`;
  return `
    <g stroke="#261a1c" stroke-width="9" stroke-linejoin="round" stroke-linecap="round">
      <path fill="#ac9676" d="M32 433Q19 257 202 237H432Q606 243 609 435Z"/>
      <path fill="#383039" d="M124 404L167 243L212 214L320 289L430 216L476 246L514 425Z"/>
      <path stroke="#a2693e" stroke-width="28" d="M182 239L225 378M457 237L416 378"/>
      ${down ? arms : ''}
      <path fill="#d18a61" d="M581 463Q631 368 494 362L265 398Q182 367 154 434L171 468Q473 494 581 463Z"/>
      <path fill="none" d="M194 456L218 410M223 463L243 418"/>
      <path fill="#503232" stroke="#cf9153" d="M425 371L488 362L510 476L447 479Z"/>
      <g transform="${tilt}">
        <path fill="#74351f" d="M178 137Q158 34 252 47Q317 4 379 42Q472 25 463 159L435 290L320 377L198 284Z"/>
        <path fill="${skin}" d="M196 159L152 140Q127 200 195 222L231 269H409L446 221Q507 195 482 137L447 159L419 88L284 67L213 101Z"/>
        <path fill="#9a887b" d="M183 111L223 83L202 190L181 150ZM450 90L464 153L434 190L411 87Z"/>
        <circle cx="166" cy="215" r="20" fill="none" stroke="#e8a451" stroke-width="11"/>
        <path fill="#a54a26" d="M195 205Q225 233 314 200Q400 230 447 197L429 298L374 360L320 344L267 361L209 293Z"/>
        ${[254, 384].map(x => `<g transform="translate(${x} 0)">
          <path fill="#bc5b29" d="M-27 286L24 287L13 310L29 332L14 351L27 390L-15 396L-23 369L-16 343L-31 321L-15 310Z"/>
          <path fill="#dda24d" d="M-29 343H28V367H-29Z"/>
        </g>`).join('')}
        <path fill="none" stroke-width="17" d="M224 125L289 139M350 134L375 126M395 121L415 ${toast ? 132 : 110}"/>
        ${down ? '<path fill="none" stroke-width="13" d="M228 159Q258 181 289 159M352 159Q384 181 415 159"/>' :
          [260, 380].map(x => `<ellipse cx="${x}" cy="164" rx="31" ry="${dizzy && x === 380 ? 10 : 19}" fill="#ffe4b3"/>
          <circle cx="${x + (dizzy ? 7 : 0)}" cy="164" r="10" fill="#f7ad3a"/>`).join('')}
        ${dizzy ? '<path fill="#add7de" stroke-width="3" d="M424 81Q390 135 426 131Q442 124 424 81"/>' : ''}
        <path fill="#321a19" d="M262 259L381 252Q318 ${toast ? 337 : down ? 264 : 295} 262 259Z"/>
        <path fill="#d37435" d="M319 201Q355 197 412 247L443 238Q411 308 320 245Q232 305 195 235L230 246Q276 197 319 201Z"/>
        <path fill="#e38a5f" d="M297 151L274 201Q313 234 364 201L343 151"/>
        <path stroke="#ffd48a" stroke-width="6" d="M290 192L302 173"/>
      </g>
      ${down ? '' : arms}
      ${dizzy ? '<path fill="#c47451" d="M72 465V395Q125 336 202 394L212 465ZM111 460V404M147 460V398M181 460V404"/>' : ''}
    </g>`;
}

// Body, identifying detail and liquid are separate so even a narrow rim stays legible.
const vessels = {
  hermes: {
    glaze: '#177674', liquid: '#68decb', radius: 73, rimY: 62,
    body: 'M87 62L9 30L31 106L60 112L38 122L103 177L135 213L146 296L84 327V338H236V327L174 296L185 213L217 177L282 122L260 112L289 106L311 30L233 62Q160 89 87 62Z',
    detail: '<path fill="#e4f6ea" d="M87 72L113 174L32 55ZM233 72L207 174L288 55ZM140 176L180 97L170 158Z"/>',
  },
  hecate: {
    glaze: '#38376e', liquid: '#99d8ff', radius: 55, rimY: 58,
    body: 'M105 58V120C-21 173 36 285 107 306L84 338H236L213 306C284 283 293 229 275 201Q341 136 254 78Q288 136 244 150L215 120V58Z',
    detail: '<path fill="#c7e7f5" d="M172 151A69 69 0 1 0 221 258A64 64 0 0 1 172 151ZM87 317H233V338H87Z"/>',
  },
  dionysus: {
    glaze: '#693471', liquid: '#b47ae1', radius: 111, rimY: 96,
    body: 'M49 96Q56 210 137 227L125 288L68 313V338H252V313L195 288L183 227Q264 210 271 96Z',
    detail: `<path stroke="#db9a56" stroke-width="16" fill="none" d="M86 182C-28 165 21 5 73 63L57 76M234 182C348 165 299 5 247 63L263 76"/>
      <g fill="#301840" stroke="#bd84ce" stroke-width="4"><circle cx="160" cy="188" r="21"/><circle cx="138" cy="153" r="21"/><circle cx="182" cy="153" r="21"/></g>`,
  },
  ares: {
    glaze: '#783530', liquid: '#f0643c', radius: 113, rimY: 69,
    body: 'M47 69L39 141L79 291L64 308V338H256V308L241 291L281 141L273 69Z',
    detail: '<path fill="#26252c" d="M41 122L94 166L116 288H78ZM279 122L226 166L204 288H242ZM65 304H255V338H65Z"/><path fill="#ff9252" d="M117 128L150 151L150 270L118 213ZM203 128L170 151L170 270L202 213Z"/><path stroke="#e1aa74" stroke-width="13" stroke-dasharray="1 41" d="M96 319H240"/>',
  },
  heracles: {
    glaze: '#985019', liquid: '#ffb739', radius: 93, rimY: 54,
    body: 'M67 54Q36 195 65 338H244L246 274H310V96H248L253 54ZM243 131H285V237H243Z',
    detail: '<path stroke="#d99e49" stroke-width="19" d="M59 110H258M58 287H261"/><path fill="#ecaa48" d="M85 163L126 131L160 146L194 131L235 163L214 232L160 272L106 232Z"/><path fill="#532c20" d="M114 167L146 178L135 192ZM206 167L174 178L185 192ZM140 207H180L160 231Z"/>',
  },
  zeus: {
    glaze: '#264182', liquid: '#538cf4', radius: 95, rimY: 58,
    body: 'M65 58L88 174L145 229L125 267L73 323V338H247V323L195 267L175 229L232 174L255 58Z',
    detail: '<path fill="#be883d" d="M63 38L110 90L160 35L210 90L257 38L244 105H76ZM125 266H195L231 312H89Z"/><path fill="#effaff" d="M167 109H208L168 152H196L133 218L149 168H122Z"/>',
  },
  cupid: {
    glaze: '#ac365d', liquid: '#f45f89', radius: 99, rimY: 81,
    body: 'M160 72C115 -18 -7 87 67 158L144 222L132 248L153 268L141 295L90 324V338H230V324L179 295L194 265L176 242L181 218L253 158C327 87 205 -18 160 72Z',
    detail: '<g fill="none" stroke="#ffbb92" stroke-width="13"><circle cx="139" cy="147" r="34"/><circle cx="181" cy="147" r="34"/><path d="M144 251L178 235M149 285L183 269"/></g>',
  },
};

function brew(id) {
  const { glaze, liquid, radius, rimY, body, detail } = vessels[id];
  return `<g stroke="#311c24" stroke-width="8" stroke-linejoin="round" stroke-linecap="round">
    <path fill="${glaze}" fill-rule="evenodd" d="${body}"/>
    <path stroke="#e2a361" d="M95 330H225"/>
    ${detail}
    <ellipse cx="160" cy="${rimY}" rx="${radius}" ry="29" fill="${liquid}" stroke="${id === 'hermes' ? '#dcebee' : '#ffc67a'}"/>
    <path fill="none" stroke="#fff1d4" d="M${176 - radius} ${rimY}Q110 ${rimY - 20} 171 ${rimY - 16}"/>
  </g>`;
}

const cloche = `<g stroke="#321f20" stroke-width="10">
  <path fill="#95603c" d="M170 74H214V106Q336 118 350 279L369 300V323Q192 360 15 323V300L34 279Q48 118 170 106Z"/>
  <circle cx="192" cy="61" r="30" fill="#d99953"/>
  <path fill="#603823" d="M235 126Q300 181 285 280L332 269Q323 171 235 126Z"/>
  <path fill="#e5a65c" stroke="none" d="M62 254Q76 139 161 129Q115 154 108 261Z"/>
  <path fill="none" stroke="#ffd48a" d="M28 301Q192 339 356 301M169 104H215"/>
  <path stroke="#714329" stroke-width="14" stroke-dasharray="13 22" d="M60 264Q193 294 324 264"/>
  <circle cx="192" cy="217" r="51" fill="#d89b54"/><circle cx="192" cy="217" r="37" fill="#ae7242"/>
</g>`;

const smashed = `<path fill="#441e26" d="M28 223Q18 182 110 182T308 186Q447 184 418 241T261 290Q42 299 28 223Z"/>
  <g stroke="#341d19" stroke-width="9" fill="#995738" stroke-linejoin="round">
    <path d="M36 172L98 96L149 119L116 154L132 209Z"/>
    <path d="M145 218L125 135L198 168L215 115L239 159L298 129L280 226Z"/>
    <path d="M302 222L331 147L401 191L380 245Z"/>
    <ellipse cx="213" cy="232" rx="88" ry="24" fill="#684033"/>
    <path fill="none" stroke="#e5a259" stroke-width="14" d="M47 163L102 103L145 120M339 154L393 191L379 227M135 234Q210 262 288 234"/>
  </g>`;

function mirror(shape) {
  return shape + `<g transform="translate(256 0) scale(-1 1)">${shape}</g>`;
}

function radial(count, y, shape) {
  return Array.from({ length: count }, (_, i) =>
    `<g transform="rotate(${360 * i / count} 128 ${y})">${shape}</g>`).join('');
}

const tarotFrame = `
  <rect x="4" y="6" width="248" height="372" rx="14" fill="#87502e"/>
  <rect x="10" y="12" width="236" height="360" rx="10" fill="#27171b" stroke="#d8aa63" stroke-width="5"/>
  <rect x="17" y="19" width="222" height="346" rx="7" fill="none" stroke="#ac7844" stroke-width="2"/>
  ${radial(2, 192, mirror(`
    <path fill="#694028" stroke="#d8aa63" stroke-width="2" d="M17 19H84L48 25Q25 25 23 54L17 81Z"/>
    <circle cx="26" cy="28" r="5" fill="#ffda89" stroke="#553222" stroke-width="2"/>
    <path stroke="#ffe299" stroke-width="2" d="M10 90V147M10 155V168M95 12H122"/>
    <path fill="#ad7943" d="M68 30L111 27L128 21V37L111 31Z"/>`))}`;

const emblems = {
  hermes: `
    ${mirror(`<path fill="#ad6637" stroke="#f3c17a" stroke-width="4" d="M121 153Q106 103 43 86L54 118L78 131L56 128L73 151L96 159L76 161L98 181Z"/>`)}
    <path fill="#68decb" d="M128 151L158 241L128 221L98 241Z"/>
    <path fill="#aa6131" stroke="#f1bf72" stroke-width="6" d="M44 156H99Q154 156 191 122V198Q154 168 99 168H44ZM46 146V178M199 115V205"/>
    <path fill="#acfff0" stroke="#8e5028" stroke-width="6" d="M68 161Q128 99 188 161Q128 223 68 161Z"/>
    <circle cx="128" cy="161" r="21" fill="#174345" stroke="#68decb" stroke-width="7"/>
    <circle cx="134" cy="153" r="6" fill="#fffbea"/>`,
  hecate: `
    <circle cx="128" cy="161" r="78" fill="#302957"/>
    <path fill="#cee6fa" stroke="#f5ffff" stroke-width="4" d="M137 85A77 77 0 1 0 204 184A62 62 0 0 1 137 85Z"/>
    <path fill="#99d8ff" stroke="#302957" stroke-width="6" d="M148 106Q91 184 148 191Q205 184 148 106Z"/>
    <path fill="#eefaff" d="M148 112L125 165L148 152Z"/>
    <path fill="#5286cc" d="M125 165L148 152V189Z"/>
    <path fill="#345698" d="M148 152L171 165L148 189Z"/>`,
  dionysus: `
    ${mirror(`
      <path fill="none" stroke="#a38841" stroke-width="5" d="M128 238Q24 220 56 115"/>
      <path fill="#839047" d="M79 212L45 197L57 193L42 168L68 178L76 161ZM114 234L78 239L79 230L56 221L84 216L95 204Z"/>
      <g transform="rotate(-25 84 125)" stroke="#f7c577" stroke-width="5">
        <path fill="#753690" d="M56 96H112Q111 143 84 143Q57 143 56 96ZM84 143V164M65 164H103"/>
        <path stroke="#b47ae1" stroke-width="9" d="M61 106H107"/>
      </g>
      <path fill="none" stroke="#b47ae1" stroke-width="8" d="M98 88C154 115 69 141 123 177"/>`)}
    <path fill="#b47ae1" stroke="#f6c475" stroke-width="4" d="M86 158L128 171L170 158Q168 212 128 224Q88 212 86 158Z"/>
    <path fill="#341535" d="M97 176L122 183Q105 197 97 176M159 176L134 183Q151 197 159 176M110 198H146Q128 220 110 198"/>`,
  ares: `
    <path fill="#b14c2c" stroke="#ffa568" stroke-width="5" d="M70 178H115L100 202L125 231H90ZM158 180H201L176 235H140L163 211L143 202ZM52 198L73 217L46 224ZM199 212L212 195L211 222Z"/>
    <circle cx="128" cy="145" r="59" fill="#48211e" stroke="#ba6337" stroke-width="16"/>
    <circle cx="128" cy="145" r="64" fill="none" stroke="#ffba6e" stroke-width="4"/>
    ${radial(8, 145, '<path fill="#f0643c" d="M120 94H136L132 145H124Z"/>')}
    <circle cx="128" cy="145" r="17" fill="#843722" stroke="#ffd38b" stroke-width="8"/>
    <path fill="#ffd390" d="M127 200L137 217L120 240L125 221L117 212Z"/>`,
  heracles: `
    <circle cx="128" cy="162" r="75" fill="#542b1d" stroke="#c47a39" stroke-width="9"/>
    ${mirror(`<path fill="#ffb739" d="M43 86L110 129L100 157Z"/>`)}
    ${radial(12, 162, '<path fill="#944a1e" stroke="#e49639" stroke-width="3" d="M106 110L128 87L150 110L128 141Z"/>')}
    <path fill="#e6a348" stroke="#68331f" stroke-width="5" d="M80 144Q62 103 106 123L128 115L150 123Q194 103 176 144L167 185L128 220L89 185Z"/>
    <path fill="#ffcd78" d="M128 125L141 163C176 172 150 212 128 191C106 212 80 172 115 163Z"/>
    <path fill="#442021" d="M89 141L118 151L107 161ZM167 141L138 151L149 161ZM112 172H144L128 188Z"/>`,
  zeus: `
    <circle cx="128" cy="162" r="65" fill="#173878" stroke="#538cf4" stroke-width="6"/>
    <g fill="none" stroke="#538cf4" stroke-width="4">
      <ellipse cx="128" cy="162" rx="30" ry="64"/>
      <ellipse cx="128" cy="162" rx="64" ry="23"/>
    </g>
    ${mirror('<ellipse cx="128" cy="162" rx="95" ry="33" transform="rotate(48 128 162)" fill="none" stroke="#efba5a" stroke-width="8"/>')}
    ${[96, 128, 160].map(x => `<path transform="translate(${x} 162)" fill="#ffedac" stroke="#173878" stroke-width="2" d="M0 -20L5 -5L17 0L5 5L0 20L-5 5L-17 0L-5 -5Z"/>`).join('')}`,
  cupid: `
    ${mirror('<path fill="#bd2446" d="M128 159Q73 164 46 234L73 220L83 241Q84 195 128 182Z"/>')}
    <g fill="none" stroke-width="14">
      <circle cx="96" cy="154" r="46" stroke="#ffba8c"/>
      <circle cx="160" cy="154" r="46" stroke="#e88b78"/>
      <path stroke="#ffba8c" d="M110 110A46 46 0 0 1 141 143"/>
    </g>
    <path fill="#b31543" stroke="#ffb3a3" stroke-width="4" d="M128 151C104 119 75 157 105 179L128 198L151 179C181 157 152 119 128 151Z"/>
    <path fill="#f45f89" d="M106 154L128 158L150 154L128 188Z"/>`,
  back: `
    <g fill="none" stroke="#b76b3e" stroke-width="9">
      <circle cx="128" cy="192" r="91"/>
      <circle cx="128" cy="192" r="73"/>
      <circle cx="128" cy="192" r="36"/>
    </g>
    ${radial(12, 192, `
      <path fill="#ad5936" stroke="#d8aa63" stroke-width="3" d="M128 121Q100 149 128 156Q156 149 128 121Z"/>
      <path fill="#f2c884" d="M122 101L128 95L134 101L128 107ZM123 119L128 114L133 119L128 124Z"/>`)}
    <path fill="#110f16" stroke="#d8aa63" stroke-width="5" d="M128 161L151 192L128 223L105 192Z"/>`,
};

function fallback(key) {
  const { w, h } = PANTHEON_ART[key];
  const tarot = key.startsWith('tarot-');
  const drawing = tarot ? tarotFrame + emblems[key.slice(6)] : key === 'table-backdrop' ? backdrop :
    key === 'cup-cloche' ? cloche : key === 'cup-smashed' ? smashed :
    key.startsWith('keeper-') ? keeper(key.slice(7)) : brew(key.slice(5));
  const align = tarot ? 'xMidYMid meet' : key === 'table-backdrop' ? 'xMidYMid slice' : 'xMidYMax meet';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" preserveAspectRatio="${align}"
    aria-hidden="true" draggable="false" style="pointer-events:none;display:block;width:100%;height:100%">${drawing}</svg>`;
}

// Share in-flight work and decoded sources, never mounted nodes. A new scene
// can join an existing decode without giving the old scene permission to paint.
const ready = new Map();
const pending = new Map();
const queue = [];
let active = 0;

async function decode(job) {
  const { key } = job;
  let decoded;
  try {
    const image = new Image();
    image.alt = '';
    image.setAttribute('aria-hidden', 'true');
    image.draggable = false;
    image.style.cssText = `pointer-events:none;display:block;width:100%;height:100%;object-fit:${
      key === 'table-backdrop' ? 'cover' : 'contain'};object-position:center bottom`;
    image.src = PANTHEON_ART[key].src;
    await image.decode();
    if (image.naturalWidth > 0 && image.naturalHeight > 0) {
      ready.set(key, image);
      decoded = image;
    }
  } catch { /* Missing or corrupt art leaves the inline drawing in place. */ }
  pending.delete(key);
  job.resolve(decoded);
  active--;
  pump();
}

function pump() {
  while (active < 3 && queue.length) {
    const job = queue.shift();
    if (!job.owners.some(current => current())) {
      pending.delete(job.key);
      job.resolve();
      continue;
    }
    active++;
    void decode(job);
  }
}

function request(key, current) {
  if (!PANTHEON_ART[key]?.src) return Promise.resolve();
  if (ready.has(key)) return Promise.resolve(ready.get(key));
  let job = pending.get(key);
  if (!job) {
    job = { key, owners: [] };
    job.promise = new Promise(resolve => { job.resolve = resolve; });
    pending.set(key, job);
    queue.push(job);
  }
  job.owners.push(current);
  pump();
  return job.promise;
}

const mounts = new WeakMap();
const paintings = new WeakMap();

function paintTarot(image, box) {
  const [w, h] = box.dataset.miniSlot !== undefined ? [48, 72] :
    box.dataset.tarotArtSlot !== undefined ? [128, 192] : [256, 384];
  try {
    const canvas = (box.ownerDocument ?? document).createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    canvas.style.cssText = 'pointer-events:none;display:block;width:100%;height:100%;object-fit:contain';
    canvas.setAttribute('aria-hidden', 'true');
    canvas.draggable = false;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(image, 0, 0, w, h);
    canvas.dataset.painted = 'true';
    box.replaceChildren(canvas);
    box.dataset.painted = 'true';
  } catch { /* Keep the inline card if canvas drawing is unavailable. */ }
}

function prepare(key, box, current) {
  const token = {};
  paintings.set(box, token);
  delete box.dataset.painted;
  box.dataset.artKey = key;
  box.style.pointerEvents = 'none';
  box.setAttribute('aria-hidden', 'true');
  box.setAttribute('draggable', 'false');
  box.innerHTML = fallback(key);
  const reveal = image => {
    if (image && current() && paintings.get(box) === token && box.isConnected &&
        box.dataset.artKey === key && image.naturalWidth > 0 && image.naturalHeight > 0) {
      if (key.startsWith('tarot-')) paintTarot(image, box);
      else box.replaceChildren(image.cloneNode());
    }
  };
  reveal(ready.get(key));
  return reveal;
}

export function paintPantheonArt(key, box, signal, cacheOnly = false) {
  if (signal?.aborted || !Object.hasOwn(PANTHEON_ART, key)) return;
  const current = () => !signal?.aborted;
  const reveal = prepare(key, box, current);
  if (!cacheOnly && !ready.has(key)) request(key, current).then(reveal);
}

function idle(work, signal) {
  const native = typeof requestIdleCallback === 'function';
  const handle = native ? requestIdleCallback(work) : setTimeout(work, 0);
  signal?.addEventListener('abort', () => {
    if (native) globalThis.cancelIdleCallback?.(handle);
    else clearTimeout(handle);
  }, { once: true });
}

export function mountPantheonArt(root, data, signal) {
  if (signal?.aborted) return;
  const token = {};
  mounts.set(root, token);
  const current = () => !signal?.aborted && mounts.get(root) === token && root.isConnected;
  const pose = 'keeper-' + keeperPose(data.keeperTipsy ?? 0);
  const { tray = [], cups = [] } = data;
  const first = new Set(['table-backdrop', pose]);
  if (cups.some(cup => !cup.id)) first.add('cup-cloche');
  for (const id of tray) {
    if (Object.hasOwn(vessels, id)) first.add('brew-' + id);
  }
  const table = tray.length || cups.length;
  const hand = table ? [...(data.hand ?? [])].sort((a, b) => a.slot - b.slot) : [];
  if (table) {
    for (const { id } of hand) if (Object.hasOwn(vessels, id)) first.add('tarot-' + id);
    first.add('tarot-back');
    for (const id of tray) if (Object.hasOwn(vessels, id)) first.add('tarot-' + id);
  }

  // Prepare every drawing before starting requests. DOM traversal and revealed
  // slot order must never determine the order of the public menu downloads.
  const targets = [];
  function draw(box, key) {
    if (box && first.has(key)) targets.push([key, prepare(key, box, current)]);
  }
  draw(root.querySelector('.pantheon-bg'), 'table-backdrop');
  draw(root.querySelector('.pantheon-keeper-art'), pose);
  for (const box of root.querySelectorAll('[data-art-box]')) {
    const slot = Number(box.dataset.artBox);
    const id = cups.length ? cups.find(cup => cup.slot === slot)?.id : tray[slot];
    draw(box, id ? 'brew-' + id : 'cup-cloche');
  }
  for (const box of root.querySelectorAll('[data-tarot-art-slot]')) {
    const card = hand.find(card => card.slot === Number(box.dataset.tarotArtSlot));
    if (card) draw(box, 'tarot-' + card.id);
  }
  const mini = root.querySelector('.feedback .mini');
  if (mini) {
    mini.replaceChildren();
    for (const { id, slot } of hand) {
      const box = (mini.ownerDocument ?? document).createElement('i');
      box.dataset.miniSlot = String(slot);
      mini.appendChild(box);
      draw(box, 'tarot-' + id);
    }
  }

  const batch = new Map([...first].map(key => [key, request(key, current)]));
  for (const [key, reveal] of targets) {
    if (!ready.has(key)) batch.get(key).then(reveal);
  }
  if (!table) return;
  Promise.all(batch.values()).then(() => {
    if (!current()) return;
    idle(() => {
      if (!current()) return;
      for (const key of Object.keys(PANTHEON_ART)) {
        if (!first.has(key)) request(key, current);
      }
    }, signal);
  });
}
