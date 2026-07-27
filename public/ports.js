/* Cruise-port coordinates (approximate harbor positions) + a name resolver.
   No cruise line's API exposes lat/lng, so this static table covers the
   regions the watched lines sail. Unresolved ports simply don't get a dot. */
(function () {
  const P = {
    // Alaska & Pacific Northwest
    'seattle': [47.602, -122.339], 'vancouver': [49.289, -123.116], 'victoria': [48.424, -123.370],
    'juneau': [58.301, -134.420], 'skagway': [59.455, -135.313], 'ketchikan': [55.342, -131.646],
    'sitka': [57.052, -135.337], 'icy strait point': [58.138, -135.446], 'hoonah': [58.110, -135.443],
    'haines': [59.235, -135.445], 'whittier': [60.772, -148.684], 'seward': [60.120, -149.443],
    'glacier bay': [58.660, -136.100], 'hubbard glacier': [59.980, -139.480],
    'endicott arm': [57.700, -133.550], 'dawes glacier': [57.510, -132.830],
    'tracy arm fjord': [57.770, -133.550], 'tracy arm': [57.770, -133.550],
    'inside passage': [52.900, -128.700], 'prince rupert': [54.315, -130.325],
    'astoria': [46.190, -123.830], 'san francisco': [37.807, -122.410],
    'los angeles': [33.740, -118.270], 'san diego': [32.716, -117.170],
    'santa barbara': [34.410, -119.690], 'catalina island': [33.340, -118.320],
    'ensenada': [31.860, -116.620], 'cabo san lucas': [22.880, -109.910],
    'puerto vallarta': [20.650, -105.250], 'mazatlan': [23.200, -106.420], 'la paz': [24.160, -110.320],
    // Florida, Gulf & Caribbean
    'miami': [25.774, -80.170], 'fort lauderdale': [26.090, -80.120], 'port canaveral': [28.410, -80.620],
    'tampa': [27.940, -82.450], 'galveston': [29.310, -94.790], 'new orleans': [29.940, -90.060],
    'nassau': [25.078, -77.340], 'freeport': [26.520, -78.770], 'bimini': [25.727, -79.300],
    'great stirrup cay': [25.827, -77.900], 'cococay': [25.820, -77.940], 'half moon cay': [24.580, -75.950],
    'key west': [24.556, -81.800], 'cozumel': [20.510, -86.950], 'costa maya': [18.720, -87.710],
    'progreso': [21.300, -89.660], 'belize city': [17.500, -88.190], 'roatan': [16.320, -86.530],
    'harvest caye': [16.080, -88.710], 'puerto quetzal': [13.920, -90.790], 'puntarenas': [9.976, -84.830],
    'colon': [9.360, -79.900], 'panama canal': [9.080, -79.680], 'panama city': [8.950, -79.560],
    'cartagena': [10.400, -75.500], 'oranjestad': [12.518, -70.036], 'willemstad': [12.104, -68.935],
    'kralendijk': [12.150, -68.280], 'george town': [19.290, -81.380], 'grand turk': [21.430, -71.140],
    'ocho rios': [18.410, -77.100], 'montego bay': [18.470, -77.920], 'falmouth': [18.490, -77.660],
    'labadee': [19.790, -72.240], 'puerto plata': [19.820, -70.700], 'samana': [19.200, -69.330],
    'cabo rojo': [17.900, -71.660], 'san juan': [18.466, -66.100], 'charlotte amalie': [18.340, -64.930],
    'st thomas': [18.340, -64.930], 'st croix': [17.750, -64.700], "st johns": [17.120, -61.850],
    'basseterre': [17.295, -62.720], 'philipsburg': [18.020, -63.045], 'tortola': [18.420, -64.610],
    'road town': [18.420, -64.610], 'castries': [14.010, -61.000], 'fort de france': [14.600, -61.070],
    'roseau': [15.300, -61.390], 'bridgetown': [13.100, -59.620], 'kingstown': [13.160, -61.230],
    'royal naval dockyard': [32.320, -64.830], 'bermuda': [32.320, -64.830],
    // Mediterranean
    'barcelona': [41.370, 2.180], 'palma de mallorca': [39.560, 2.630], 'ibiza': [38.910, 1.440],
    'valencia': [39.440, -0.320], 'alicante': [38.340, -0.490], 'malaga': [36.710, -4.420],
    'cadiz': [36.530, -6.290], 'gibraltar': [36.140, -5.360], 'lisbon': [38.700, -9.160],
    'porto': [41.180, -8.700], 'leixoes': [41.180, -8.700], 'bilbao': [43.350, -3.020],
    'la coruna': [43.370, -8.390], 'le verdon': [45.540, -1.060], 'bordeaux': [44.860, -0.550],
    'sete': [43.400, 3.690], 'marseille': [43.310, 5.370], 'toulon': [43.120, 5.930],
    'cannes': [43.550, 7.020], 'nice': [43.700, 7.280], 'villefranche': [43.700, 7.310],
    'monte carlo': [43.730, 7.420], 'ajaccio': [41.920, 8.740], 'portofino': [44.300, 9.210],
    'santa margherita': [44.330, 9.210], 'genoa': [44.400, 8.930], 'la spezia': [44.100, 9.830],
    'marina di carrara': [44.030, 10.040], 'livorno': [43.550, 10.300], 'civitavecchia': [42.090, 11.790],
    'naples': [40.840, 14.250], 'salerno': [40.680, 14.770], 'amalfi': [40.630, 14.600],
    'sorrento': [40.630, 14.370], 'messina': [38.190, 15.560], 'catania': [37.500, 15.100],
    'palermo': [38.130, 13.370], 'valletta': [35.900, 14.510], 'cagliari': [39.210, 9.110],
    'dubrovnik': [42.640, 18.090], 'split': [43.510, 16.440], 'kotor': [42.420, 18.770],
    'koper': [45.550, 13.730], 'venice': [45.440, 12.320], 'trieste': [45.650, 13.770],
    'ravenna': [44.490, 12.280], 'chioggia': [45.220, 12.280], 'corfu': [39.620, 19.920],
    'sarande': [39.870, 20.010], 'katakolon': [37.640, 21.320], 'santorini': [36.420, 25.430],
    'mykonos': [37.450, 25.330], 'athens': [37.940, 23.640], 'piraeus': [37.940, 23.640],
    'rhodes': [36.450, 28.230], 'chania': [35.490, 24.070], 'souda bay': [35.490, 24.070],
    'heraklion': [35.340, 25.130], 'kusadasi': [37.870, 27.260], 'ephesus': [37.870, 27.260],
    'bodrum': [37.030, 27.430], 'istanbul': [41.020, 28.980], 'alexandria': [31.200, 29.890],
    // Northern Europe & Atlantic islands
    'amsterdam': [52.380, 4.900], 'zeebrugge': [51.330, 3.200], 'bruges': [51.330, 3.200],
    'le havre': [49.490, 0.110], 'cherbourg': [49.650, -1.620], 'portsmouth': [50.810, -1.090],
    'southampton': [50.900, -1.410], 'dover': [51.130, 1.330], 'liverpool': [53.400, -3.000],
    'dublin': [53.300, -6.140], 'dun laoghaire': [53.290, -6.130], 'belfast': [54.610, -5.910],
    'glasgow': [55.950, -4.760], 'greenock': [55.950, -4.760], 'edinburgh': [55.990, -3.400],
    'invergordon': [57.690, -4.170], 'kirkwall': [58.980, -2.960], 'lerwick': [60.150, -1.140],
    'stornoway': [58.210, -6.390], 'reykjavik': [64.150, -21.940], 'isafjordur': [66.070, -23.130],
    'akureyri': [65.690, -18.090], 'siglufjordur': [66.150, -18.910], 'nuuk': [64.170, -51.740],
    'qaqortoq': [60.720, -46.030], 'prince christian sound': [60.050, -43.500],
    'bergen': [60.390, 5.310], 'alesund': [62.470, 6.150], 'geiranger': [62.100, 7.200],
    'flam': [60.860, 7.110], 'stavanger': [58.970, 5.730], 'oslo': [59.900, 10.740],
    'copenhagen': [55.690, 12.600], 'hamburg': [53.540, 9.970], 'kiel': [54.320, 10.130],
    'warnemunde': [54.180, 12.090], 'stockholm': [59.320, 18.070], 'helsinki': [60.150, 24.950],
    'tallinn': [59.440, 24.760], 'visby': [57.640, 18.280],
    'funchal': [32.640, -16.910], 'ponta delgada': [37.740, -25.660], 'santa cruz de tenerife': [28.460, -16.240],
    'tenerife': [28.460, -16.240], 'las palmas': [28.130, -15.420], 'las palmas de gran canaria': [28.130, -15.420],
    'lanzarote': [28.960, -13.550], 'casablanca': [33.600, -7.610], 'tangier': [35.790, -5.810],
    // US Northeast & Canada
    'new york': [40.700, -74.010], 'new york city': [40.700, -74.010], 'boston': [42.350, -71.040],
    'newport': [41.490, -71.320], 'portland': [43.660, -70.250], 'eastport': [44.900, -66.980],
    'bar harbor': [44.390, -68.200], 'saint john': [45.270, -66.060], 'halifax': [44.640, -63.570],
    'sydney': [46.140, -60.190], 'charlottetown': [46.230, -63.120], 'quebec city': [46.810, -71.200],
    'corner brook': [48.950, -57.940],
    // Hawaii
    'honolulu': [21.300, -157.860], 'kahului': [20.900, -156.470], 'hilo': [19.730, -155.060],
    'kona': [19.640, -155.990], 'nawiliwili': [21.950, -159.350],
  };

  const norm = (s) => String(s || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[.']/g, '').replace(/\s+/g, ' ').trim();

  // "Ketchikan (Ward Cove), Alaska" → try "ketchikan (ward cove)", the paren
  // content, the part before the parens, then first segment of "/" or "&".
  window.resolvePortCoord = function (name) {
    const n = norm(name).replace(/,.*$/, '');
    const paren = n.match(/\(([^)]+)\)/)?.[1];
    const candidates = [
      n,
      paren,
      n.replace(/\s*\([^)]*\)/g, '').trim(),
      ...n.replace(/\s*\([^)]*\)/g, '').split(/\s*[/&]\s*/),
    ].filter(Boolean).flatMap((c) => [c, c.replace(/^the /, '')]);
    for (const c of candidates) {
      if (c !== 'cruising' && P[c]) return P[c];
    }
    return null;
  };
})();
