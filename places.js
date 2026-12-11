// Workbook activity rows. Generic restaurants and the undecided airport have no coordinates.
window.placeRows = {
  3:['Soekarno–Hatta (CGK)',-6.1275,106.6537],
  8:['Seoul Station',37.5547,126.9707],50:['Airbnb Hongdae',37.5572,126.9237],60:['VandS Clinic Myeongdong',37.5640,126.9837],
  87:['Incheon Airport',37.4492,126.4504],90:['Kansai International Airport',34.4359,135.2438],91:['Shin-Imamiya Station',34.6501,135.5016],
  93:['Hotel Chuo Bridge',34.6486,135.5050],95:['Dotonbori · Glico Sign',34.6688,135.5013],96:['Halal Ramen Honolu Osaka Namba',34.6618,135.4980,true],
  97:['Hozenji Yokocho',34.6680,135.5021],98:['Shinsaibashi-suji Shopping Street',34.6740,135.5014],100:['Hotel Chuo Bridge',34.6486,135.5050],
  104:['Tanimachi 4-chome Station',34.6818,135.5170],105:['Nishinomaru Garden',34.6865,135.5230],106:['Osaka Castle Park',34.6863,135.5297],
  109:['Kema Sakuranomiya Park',34.7070,135.5188,true],111:['Hotel Chuo Bridge',34.6486,135.5050],113:['Shinsekai · Tsutenkaku',34.6525,135.5063],114:['Hotel Chuo Bridge',34.6486,135.5050],
  118:['Kintetsu-Nara Station',34.6843,135.8273],119:['Nara Park',34.6850,135.8430,true],120:['Todai-ji · Great Buddha Hall',34.6890,135.8398],122:['Kasuga Taisha',34.6814,135.8484],
  125:['Arashiyama · Bamboo Grove',35.0169,135.6713],127:['Shinkyogoku Shopping Street',35.0052,135.7674,true],128:['Teramachi / Kawaramachi',35.0055,135.7669,true],130:['Pontocho Alley',35.0060,135.7711,true],132:['Hotel Chuo Bridge',34.6486,135.5050],
  137:['Kyoto Station',34.9851,135.7588],139:['Ginkaku-ji',35.0270,135.7982],140:["Philosopher’s Path",35.0216,135.7948,true],142:['Kyoto Mosque',35.0247,135.7707,true],
  143:['Kyoto Mosque',35.0247,135.7707,true],146:['Kyoto Station',34.9851,135.7588],147:['Tokyo Station',35.6812,139.7671],
  149:['Ace Inn Asakusa',35.72183,139.79502],188:['Ace Inn Asakusa',35.72183,139.79502],
  157:['Chidorigafuchi',35.6907,139.7473,true],159:['Meguro River · Nakameguro',35.6450,139.6986,true],162:['Senso-ji',35.7148,139.7967],163:['Nakamise Shopping Street',35.7126,139.7966],164:['Sumida Park',35.7136,139.8006,true],166:['Tokyo Solamachi',35.7101,139.8108],167:['Asakusa Sushi Ken',35.7156,139.7948,true],168:['Tokyo Skytree Town',35.7101,139.8108],
  175:['Shinjuku Gyoen',35.6852,139.7101,true],177:['Takeshita Street',35.6712,139.7047],179:['Omotesando',35.6653,139.7121,true],181:['Hachiko · Shibuya Crossing',35.6587,139.7006],182:['Shinjuku Station',35.6909,139.7003],184:['Shinjuku · Kabukicho',35.6950,139.7026,true],
  190:['teamLab Planets TOKYO',35.6491,139.7898],193:['Ginza',35.6719,139.7650,true],195:['Akihabara',35.6984,139.7730,true]
};

// Access points and repeated hotel starts/returns, matched to Sheet1 row IDs.
window.routeAnchors = {
  24:['Al Madina Masjid Busan',35.079905,128.970235],
  103:['Hotel Chuo Bridge',34.6486,135.5050],117:['Hotel Chuo Bridge',34.6486,135.5050],
  107:['Area makan siang · Osaka Castle Park',34.685235,135.529204,true],
  135:['Hotel Chuo Bridge',34.6486,135.5050],
  152:['Ace Inn Asakusa',35.72183,139.79502],155:['Ace Inn Asakusa',35.72183,139.79502],
  169:['Ace Inn Asakusa',35.72183,139.79502],173:['Ace Inn Asakusa',35.72183,139.79502],
  183:['Halal Wagyu Ramen Shinjuku-tei',35.69184,139.706406],
  185:['Ace Inn Asakusa',35.72183,139.79502]
};

// Display-only references for activities without a confirmed stop. The route
// row is the destination of the existing mapped leg; area rows use nearby stops.
window.routePinReferences = {
  13:14,16:17,23:24,26:27,28:29,31:32,
  51:52,53:54,57:58,61:62,63:64,69:70,72:73,74:75,76:77,
  83:84,86:87,89:90,92:93,94:95,99:100,
  108:109,110:111,121:122,124:125,126:127,131:132,
  136:137,138:139,141:142,145:146,148:149,
  156:157,158:159,161:162,165:166,174:175,176:177,180:181,189:190,191:193,194:195
};
window.areaPinReferences = {
  88:[87,'Area keberangkatan ICN · gate belum ditentukan'],
  112:[111,'Area Shinsekai / Hotel Chuo Bridge · restoran belum dipilih'],
  123:[122,'Area Nara Park · restoran belum dipilih'],129:[128,'Area Kawaramachi · restoran belum dipilih'],
  144:[143,'Area Kyoto Mosque · restoran belum dipilih'],150:[149,'Area Ace Inn Asakusa · restoran belum dipilih'],
  151:[149,'Area Ace Inn Asakusa · titik acuan, tujuan malam belum ditentukan'],
  160:[159,'Area Nakameguro · restoran belum dipilih'],178:[177,'Area Harajuku · restoran belum dipilih'],
  192:[193,'Area Ginza · restoran belum dipilih'],196:[195,'Area Akihabara · restoran belum dipilih'],
  197:[195,'Akihabara · titik acuan, lokasi ambil bagasi belum ditentukan']
};
window.pinPlaceSources = {
  24:'https://pray.zone/saha-gu/mosques/al-madina-masjid-busan',
  183:'https://www.navitime.co.jp/poi?spot=01378-95521604759'
};

// Ordered station chains checked against the operators' network maps. These describe
// a line/transfer, not a confirmed departure at the time in the spreadsheet.
window.japanConnections = {
  91:['JR Kansai Airport Rapid: Kansai-airport → Hineno → Tennoji → Shin-Imamiya; satu layanan langsung, tanpa pindah kereta','jr'],
  89:['Pesawat: Incheon (ICN) → Kansai (KIX). Cek jadwal pada tiket.'],
  92:['Jalan kaki: Shin-Imamiya → Hotel Chuo Bridge'],
  94:['Jalan kaki → Dobutsuen-mae (M22) → Midosuji Line → Namba (M20) → jalan kaki ke Dotonbori','osaka'],
  99:['Namba (M20) → Midosuji Line → Dobutsuen-mae (M22) → jalan kaki ke hotel','osaka'],
  104:['Dobutsuen-mae (M22) → Midosuji Line → Hommachi (M18/C16) → Chuo Line → Tanimachi 4-chome (C18)','osaka'],
  110:['Sakuranomiya (O10) → JR Osaka Loop Line → Shin-Imamiya (O19) → jalan kaki ke hotel','jr'],
  118:['Dobutsuen-mae (M22) → Midosuji Line → Namba (M20) → jalan kaki ke Osaka-Namba (A01) → Kintetsu Namba/Nara Line → Kintetsu-Nara (A28)','osaka','kintetsu'],
  121:['Jalan kaki: Todai-ji → Kasuga Taisha'],
  124:['Kintetsu-Nara → Yamato-Saidaiji → Kintetsu Kyoto Line → Kyoto → JR Sagano Line → Saga-Arashiyama. Cek apakah perlu pindah kereta di Yamato-Saidaiji.','kintetsu','jr'],
  126:['Randen Arashiyama → Sai → jalan kaki ke Hankyu Saiin (HK83) → Kyoto Main Line → Kyoto-Kawaramachi (HK86)','randen','hankyu'],
  131:['Kyoto-Kawaramachi (HK86) → Hankyu Kyoto Main Line → Osaka-Umeda (HK01) → jalan kaki ke Umeda (M16) → Midosuji Line → Dobutsuen-mae (M22)','hankyu','osaka'],
  132:['Jalan kaki: Dobutsuen-mae → Hotel Chuo Bridge'],
  147:['Kyoto → Tokyo · Tokaido Shinkansen Nozomi','shinkansen'],
  148:['Tokyo (JY01) → JR Yamanote Line → Ueno (JY05/H18) → Tokyo Metro Hibiya Line → Iriya (H19), lalu jalan kaki dari pintu 4 ke Ace Inn Asakusa.','east','metro','ace'],
  158:['Kudanshita (Z06) → Hanzomon Line → Shibuya (Z01/TY01) → Tokyu Toyoko Line → Naka-meguro (TY03)','metro','tokyu'],
  161:['Naka-meguro (H01) → Hibiya Line → Ueno (H18/G16) → Ginza Line → Asakusa (G19)','metro'],
  165:['Jalan kaki via Sumida River Walk → Tokyo Skytree','sumida'],
  169:['Jalan kaki: area Tokyo Skytree → Ace Inn Asakusa','ace'],
  176:['Shinjuku (JY17) → JR Yamanote Line arah Shibuya → Harajuku (JY19)','east'],
  180:['Omote-sando (G02) → Tokyo Metro Ginza Line → Shibuya (G01)','metro'],
  182:['Shibuya (JY20) → JR Yamanote Line arah Shinjuku → Shinjuku (JY17)','east'],
  191:['Toyosu (Y22) → Tokyo Metro Yurakucho Line → Ginza-itchome (Y19); bukan stasiun Ginza','metro'],
  194:['Ginza (H09) → Tokyo Metro Hibiya Line → Akihabara (H16)','metro']
};

window.operatorSources = {
  jr:['JR West','https://www.westjr.co.jp/global/en/timetable/pdf/index_all_en.pdf'],
  osaka:['Osaka Metro','https://subway.osakametro.co.jp/guide/routemap.php'],
  kintetsu:['Kintetsu','https://www.kintetsu.co.jp/foreign/english/about/station/route_map/index.html'],
  hankyu:['Hankyu','https://www.hankyu.co.jp/station/pdf/en/map_railway_kyoto_en.pdf'],
  randen:['Randen','https://www.keifuku.co.jp/randen/'],
  shinkansen:['JR Central','https://global.jr-central.co.jp/en/'],
  metro:['Tokyo Metro','https://www.tokyometro.jp/en/subwaymap/index.html'],
  tokyu:['Tokyu','https://www.tokyu.co.jp/global/railway/'],
  east:['JR East','https://www.jreast.co.jp/e/routemaps/pdf/routemap_majorrailsub.pdf'],
  ace:['Ace Inn Asakusa · akses','https://ace-inn.jp/asakusa/access'],
  sumida:['Sumida River Walk','https://www.openstreetmap.org/way/852229511']
};

window.pendingRows = {
  108:'Titik makan siang belum dipilih; pilihan Metro/JR di sheet bukan rute final.',
  136:'Sheet belum menetapkan urutan jalur JR/Metro. Cek koneksinya sebelum berangkat.',
  141:'Titik naik taksi di Philosopher’s Path belum ditentukan.',145:'Restoran/titik jemput dekat masjid belum dipilih.',
  152:'Hotel sudah diketahui, tetapi titik awal dan jalur pulang belum ditentukan.',156:'Sheet menyebut Iriya, Ueno dan Kudanshita. Jalur lanjutan dan stasiun transfer belum pasti.',
  174:'Sheet menyebut Hibiya dan Marunouchi. Stasiun transfer belum ditentukan.',183:'Cabang Shinjuku-tei belum dikonfirmasi.',185:'Sheet menyebut area Iriya dan jalan kaki ke hotel. Jalur kereta dari Shinjuku belum dipilih.',
  189:'Sheet menyebut Hibiya dan Yurakucho. Stasiun transfer menuju Toyosu belum ditentukan.',197:'Perlu pilih Narita atau Haneda dan tetapkan titik ambil bagasi.',198:'Bandara, terminal dan penerbangan belum dikonfirmasi.'
};
