// Everything that differs between the two mountains and is not map data. Reasons and sources: work/research/attitash.md.
(() => {
  const NV = (window.NV = window.NV || {});
  NV.sites = {
    nashoba: {
      tagline: 'The local hill, lit up at night',
      place: 'Westford, Massachusetts',
      stats: { vertical: 240, trails: 17, lifts: 10, summit: 430 },
      // camera = target + dir * d; y = ty + 20 + d * rise; d grows from near to far in 20 m steps until every point fits
      overview: { tx: 795, tz: 975, ty: 84, dirX: 0.86, dirZ: -0.51, rise: 0.12, near: 300, far: 1000,
        pts: [[560, 1050], [610, 760], [650, 1160], [690, 1200], [985, 1095], [890, 760]] },
      // camera x, z, metres above ground, look-at x, z, caption
      tour: [
        [600, 1235, 38, 860, 930, 'The summit'],
        [648, 1105, 16, 755, 860, 'Down Nashoba Slope'],
        [700, 985, 14, 790, 770, 'Down Nashoba Slope'],
        [765, 850, 16, 880, 850, 'Down Nashoba Slope'],
        [880, 795, 26, 950, 950, 'The lodge'],
        [1015, 850, 26, 955, 980, 'The lodge'],
        [1050, 960, 32, 860, 1020, 'Up Wardance'],
        [880, 1015, 20, 720, 1095, 'Up Wardance'],
        [775, 1068, 20, 640, 1130, 'Up Wardance'],
        [660, 1135, 34, 420, 1060, 'Over the back'],
        [440, 1040, 50, 160, 1010, 'The tubing park'],
        [270, 880, 40, 130, 1040, 'The tubing park'],
        [330, 640, 75, 560, 960, 'The whole hill'],
        [750, 470, 95, 740, 960, 'The whole hill'],
      ],
      tourSpeed: 27, // top speed, m/s
      start: { lift: 'Wardance Triple', x: 937.518, z: 1002.897, yaw: -2.10726, label: 'Lodge' },
      bases: [{ name: 'Lodge', x: 937.518, z: 1002.897, yaw: -2.10726 }],
      lifts: {
        'Sundance Triple': { speed: 2.3, detachable: false, spacing: 14, paint: '#34503f', terminal: 'classic' },
        'Snowdance Double': { speed: 2.3, detachable: false, spacing: 13, paint: '#aab0b4', terminal: 'classic' },
        'Chief Triple': { speed: 2.3, detachable: false, spacing: 14, paint: '#8d959b', terminal: 'classic' },
        'Wardance Triple': { speed: 2.3, detachable: false, spacing: 14, paint: '#34503f', terminal: 'classic' },
      },
      night: { lamps: true },
      snowmaking: 'mixed', // lances and fan guns
    },
    attitash: {
      tagline: 'Two peaks above the Saco River',
      place: 'Bartlett, New Hampshire',
      stats: { vertical: 1750, trails: 76, lifts: 8, summit: 2350 }, // the resort's published figures
      // over the Saco valley north-west of the hill, looking south-south-east: Bear Peak right, Attitash left, both bases in front
      overview: { tx: 1880, tz: 1400, ty: 332, dirX: -0.389, dirZ: -0.9212, rise: 0.211, near: 1150, far: 1750,
        pts: [[3043, 2051], [1072, 2395], [743, 952], [2250, 505], [358, 1923], [3240, 1126]] },
      tour: [
        [3078, 2112, 42, 2700, 800, 'The top of Attitash'],
        [3092, 1935, 38, 3090, 1700, 'Down Saco'],
        [3080, 1760, 28, 2900, 1560, 'Down Saco'],
        [2945, 1625, 30, 2860, 1450, 'Down Saco'],
        [2858, 1475, 36, 2990, 1370, 'Down Saco'],
        [2985, 1372, 44, 3160, 1235, 'Down Saco'],
        [3165, 1235, 40, 3235, 1040, 'Down Saco'],
        [3236, 1080, 36, 3080, 922, 'Down Saco'],
        [2990, 900, 40, 2780, 740, 'Down Saco'],
        [2650, 660, 38, 2380, 545, 'Down Saco'],
        [2440, 520, 30, 2240, 495, 'The Attitash base'],
        [2330, 400, 42, 2200, 640, 'The Attitash base'],
        [2060, 410, 50, 2120, 800, 'The Attitash base'],
        [1700, 700, 90, 1330, 1150, 'Across to Bear Peak'],
        [1420, 1150, 95, 1150, 2000, 'Across to Bear Peak'],
        [1290, 1800, 80, 1075, 2380, 'Across to Bear Peak'],
        [1150, 2440, 48, 800, 1500, 'Down Illusion'],
        [975, 2225, 34, 860, 1950, 'Down Illusion'],
        [840, 1985, 32, 670, 1780, 'Down Illusion'],
        [672, 1790, 32, 685, 1500, 'Down Illusion'],
        [702, 1500, 30, 690, 1220, 'Down Illusion'],
        [700, 1230, 34, 560, 1070, 'The Grand Summit Hotel'],
        [690, 1010, 40, 540, 1080, 'The Grand Summit Hotel'],
        [640, 830, 50, 800, 1150, 'The Bear Peak base'],
        [1000, 520, 150, 1150, 1700, 'The whole mountain'],
        [1550, 250, 330, 1880, 1500, 'The whole mountain'],
      ],
      tourSpeed: 52,
      start: { lift: 'The Mountaineer', x: 2163, z: 485, yaw: 2.944, label: 'Base lodge' },
      bases: [
        { name: 'Attitash base', x: 2163, z: 485, yaw: 2.944 },
        { name: 'Bear Peak base', x: 676, z: 921, yaw: 2.96 },
      ],
      // spacing = metres between chairs at line speed. Speeds and riders an hour: liftblog, newenglandskihistory, OpenStreetMap
      lifts: {
        'The Mountaineer': { speed: 5.08, detachable: true, spacing: 30.5, paint: '#aab0b4', terminal: 'modern', maker: 'Leitner-Poma', year: 2023, drive: 'bottom' },
        'Flying Yankee': { speed: 5.08, detachable: true, spacing: 26, paint: '#aab0b4', terminal: 'modern', maker: 'Garaventa CTEC', year: 1998 },
        'Flying Bear': { speed: 5.08, detachable: true, spacing: 39, paint: '#aab0b4', terminal: 'modern', maker: 'Doppelmayr', year: 1995 },
        'Abenaki Quad': { speed: 2.55, detachable: false, spacing: 15.4, paint: '#aab0b4', terminal: 'classic', maker: 'Doppelmayr', year: 1994 },
        'Progression': { speed: 2.1, detachable: false, spacing: 16.8, paint: '#aab0b4', terminal: 'classic', maker: '', year: 2022 },
        'Kachina Triple': { speed: 2.2, detachable: false, spacing: 13.2, paint: '#aab0b4', terminal: 'classic', maker: 'Borvig', year: 1997 },
        'Learning Center Triple': { speed: 1.5, detachable: false, spacing: 13.5, paint: '#aab0b4', terminal: 'classic', maker: 'CTEC', year: 1988 },
      },
      night: { lamps: false }, // no night skiing here
      snowmaking: 'fan', // SMI fan guns, 90 of them bought in 2007
      groups: [
        { title: 'Attitash', trails: ['Far Out', 'Stoney Brook', 'Inside Out', "Councilor's Run", 'The Learning Center', 'Middle Saco', 'Northwest Passage', 'Lower Saco', "Thad's Choice", 'Moat', 'Straight Shot', 'Lower Highway', 'Cathedral', 'Upper Saco', 'Stoney Brook Bypass', 'Middle Highway', 'Alley Way', 'Hunky Dory', 'Upper Highway', 'Hall Street', 'Homeward Bound', 'Turkey Chute', 'Farther Out', 'Carrigan', "Chicken's Option", 'Spillway', 'Middle Ptarmigan', 'White Horse', 'Tightrope', "Wilfred's Gawm", "Tim's Trauma", 'Grandstand', "Idiot's Option", 'Upper Ptarmigan', "Humphrey's Ledge", 'Ammonoosuc'] },
        { title: 'Bear Peak', trails: ['Bearback', 'Moonbeam', 'Bear Necessity', 'Chilly Mac', 'Blueberry Lane', 'Bearfoot Creek Trail', "Billy's BBQ", 'Bear Notch Pass', 'Hotel Way', 'Blueberry Boulevard', 'Bear Right', 'Wandering Skis', 'Illusion', 'Lower Snowdancer', 'Morning Star', 'Pinball Alley', 'Trillium', "Cub's Cut", 'Bearfoot', 'Arcade', 'Lower Kachina', 'Snowdancer', 'Middle Kachina', 'Tilt', 'Crawford Path', 'Lower Myth Maker', 'Avenger', 'Upper Kachina', 'Upper Myth Maker', 'Lift Line', 'Quiver', 'Kachina Falls', 'Just Bearly'] },
      ],
      // what the map lacks among the houses at Bearfoot Creek and Mountainside: footprints and tree canopy read off the aerial photo (tree: x, z)
      extra: {
        houses: [[[1493.0,628.5],[1506.2,630.3],[1503.7,648.2],[1490.5,646.3]],[[1412.9,666.8],[1422.5,660.7],[1432.4,676.6],[1422.8,682.6]],[[1390.0,666.7],[1401.3,670.8],[1396.7,683.3],[1385.4,679.2]],[[1548.2,658.7],[1568.2,663.7],[1565.2,676.0],[1545.1,671.0]],[[1451.7,694.8],[1478.0,685.2],[1481.6,695.2],[1455.3,704.8]],[[1458.1,726.4],[1474.9,716.8],[1481.9,728.9],[1465.1,738.6]],[[1391.9,722.6],[1408.9,719.6],[1411.5,734.1],[1394.4,737.1]],[[1363.2,753.3],[1380.9,757.0],[1378.1,770.1],[1360.5,766.3]],[[1365.8,789.9],[1378.4,780.1],[1386.2,790.1],[1373.6,799.9]],[[1536.6,811.5],[1548.8,816.9],[1540.7,835.2],[1528.5,829.8]],[[1471.0,833.8],[1486.9,834.9],[1485.7,852.9],[1469.7,851.8]]],
        trees: [1356,612,1356,646,1356,904,1357,845,1359,617,1360,812,1360,881,1362,806,1363,776,1364,709,1366,720,1367,714,1367,818,1368,646,1368,689,1368,750,1369,619,1369,725,1373,669,1374,714,1374,720,1374,751,1375,737,1375,778,1376,854,1378,673,1378,746,1378,861,1378,901,1379,633,1379,895,1380,740,1380,889,1381,753,1381,776,1381,812,1381,883,1382,668,1383,690,1383,718,1384,683,1384,781,1385,633,1385,770,1385,860,1387,730,1387,815,1388,741,1388,765,1389,778,1391,772,1391,821,1392,718,1392,785,1392,854,1395,743,1395,766,1396,693,1396,869,1397,621,1399,748,1400,612,1400,628,1401,788,1402,683,1404,674,1404,782,1406,626,1406,632,1407,680,1407,791,1408,861,1409,637,1409,747,1409,799,1410,685,1410,703,1410,784,1412,794,1413,615,1413,695,1414,857,1415,633,1415,840,1416,703,1416,748,1416,786,1417,685,1417,798,1418,612,1418,804,1419,708,1419,792,1420,694,1420,829,1421,756,1422,819,1422,841,1422,879,1423,615,1423,813,1423,860,1424,633,1424,807,1425,884,1425,891,1425,897,1426,827,1428,821,1428,843,1429,759,1429,765,1429,815,1430,809,1430,863,1430,900,1431,791,1432,770,1433,618,1434,638,1434,755,1434,804,1435,765,1436,779,1436,786,1436,845,1437,792,1438,773,1438,815,1439,809,1440,893,1442,784,1442,820,1444,791,1444,814,1446,891,1447,796,1448,702,1448,730,1449,633,1449,765,1450,756,1450,816,1450,870,1452,738,1452,822,1453,725,1453,811,1453,877,1454,761,1454,797,1455,777,1455,828,1457,644,1458,782,1458,802,1459,612,1459,755,1459,822,1460,816,1460,831,1460,838,1460,882,1461,623,1463,778,1463,799,1464,758,1466,752,1468,631,1468,770,1469,777,1470,623,1470,715,1470,747,1470,797,1471,644,1475,706,1475,771,1475,777,1475,801,1476,745,1479,714,1481,740,1482,623,1482,654,1482,704,1482,798,1482,804,1482,817,1483,680,1483,722,1484,686,1485,617,1485,716,1485,776,1485,879,1486,630,1487,691,1487,738,1487,770,1488,624,1488,637,1488,798,1488,890,1489,817,1489,858,1492,733,1492,747,1492,766,1492,773,1493,653,1493,795,1496,800,1496,845,1496,851,1496,889,1497,857,1497,863,1498,656,1500,884,1501,841,1503,623,1504,796,1504,894,1505,654,1505,887,1506,684,1507,618,1507,804,1508,612,1508,819,1509,642,1509,718,1510,702,1510,753,1511,650,1511,812,1513,635,1514,613,1515,642,1515,684,1515,745,1516,691,1516,697,1516,722,1517,704,1517,712,1517,758,1520,750,1521,688,1524,683,1525,724,1526,893,1527,639,1527,751,1527,774,1527,780,1528,671,1528,836,1529,846,1530,629,1530,768,1531,713,1531,726,1531,791,1532,676,1532,897,1533,777,1533,852,1534,667,1534,741,1534,786,1534,858,1535,771,1536,613,1536,842,1537,673,1537,711,1537,726,1538,732,1538,808,1540,668,1540,742,1540,776,1540,849,1540,876,1542,614,1542,856,1543,656,1543,674,1543,704,1545,714,1545,807,1546,734,1547,793,1547,834,1547,885,1548,802,1548,854,1548,879,1549,617,1549,687,1550,676,1551,655,1551,712,1551,807,1552,730,1552,796,1552,820,1552,859,1553,814,1553,826,1553,895,1554,802,1554,901,1555,717,1555,769,1555,865,1556,645,1556,762,1557,710,1558,780,1558,822,1559,655,1559,805,1561,715,1561,785,1561,817,1561,904,1562,642,1562,679,1562,689,1563,766,1563,888,1564,810,1565,647,1565,654,1565,684,1566,879,1567,692,1567,759,1567,801,1569,659,1569,884,1570,679,1570,893,1571,697,1572,665,1572,673,1572,689,1572,899,1576,894,1577,746,1579,783,1580,739,1582,612,1585,746,1586,695,1587,864,1588,824,1589,687,1589,774,1590,871,1590,877,1592,632,1593,692,1593,745,1593,781,1594,626,1594,825,1596,871,1597,727,1597,890,1597,896,1598,634,1598,741,1598,834,1598,877,1600,627,1600,901,1601,639,1601,722,1602,870,1603,826,1604,659,1604,832,1605,624,1605,688,1605,819,1606,665,1607,786,1609,619,1609,680,1609,702,1609,827,1609,874,1609,901,1610,613,1610,693,1611,674,1611,762,1614,666,1614,768,1614,878,1615,872,1615,902,1616,709,1617,671,1619,744,1620,822,1620,868,1621,666,1621,712,1621,883,1622,875,1626,630,1626,657,1626,868,1626,880,1628,874,1629,612,1629,652,1630,646,1630,791,1631,620,1631,671,1631,712,1634,701,1635,788,1637,621,1637,676,1637,747,1639,741,1639,894,1640,700,1640,752,1640,874,1640,880,1641,758,1642,612,1642,631,1642,653,1642,764,1642,888,1643,659,1643,726,1645,622,1645,844,1647,675,1648,652,1648,730,1648,867,1649,615,1650,660,1650,680,1650,839,1651,621,1652,695,1652,824,1653,674,1653,870,1654,795,1655,685,1655,716,1656,617,1656,769,1657,660,1658,691,1659,813,1660,820,1662,672,1662,805,1662,831,1663,868,1664,859,1665,645,1665,651,1666,752,1666,893,1667,795,1667,834,1669,871,1671,829,1672,895,1673,791,1673,814,1673,857,1674,770,1674,880,1675,633,1675,665,1675,864,1677,756,1677,850,1678,764,1679,843,1681,834,1681,885,1682,735,1682,793,1684,728,1685,904,1687,612,1687,620,1687,660,1687,723,1688,645,1689,652,1689,668,1690,728,1692,657,1692,663,1692,767,1692,783,1692,802,1692,808,1693,723,1693,789,1696,732,1696,760,1697,799,1697,840,1698,661,1698,726,1698,754,1698,825,1699,628,1699,696,1699,747],
      },
      // summer rides, closed since 2019: track centre lines, top to bottom (the coaster only where the photo shows it)
      attractions: {
        slide: [[2601,1313],[2638,1290],[2681,1255],[2686,1249],[2703,1226],[2703,1223],[2703,1216],[2700,1213],[2696,1211],[2688,1212],[2635,1229],[2628,1230],[2623,1228],[2619,1224],[2618,1217],[2620,1207],[2618,1203],[2615,1200],[2610,1199],[2606,1200],[2595,1206],[2590,1207],[2571,1201],[2557,1194],[2543,1193],[2539,1190],[2537,1185],[2538,1179],[2543,1166],[2542,1161],[2539,1158],[2532,1154],[2510,1160],[2506,1158],[2503,1154],[2503,1145],[2512,1134],[2514,1130],[2512,1123],[2509,1119],[2502,1118],[2487,1121],[2467,1119],[2445,1111],[2408,1102],[2402,1098],[2387,1075],[2372,1071],[2368,1067],[2367,1062],[2369,1055],[2374,1051],[2383,1048],[2388,1045],[2390,1041],[2390,1036],[2389,1031],[2384,1027],[2368,1025],[2363,1022],[2360,1019],[2359,1013],[2360,1009],[2363,1006],[2374,1000],[2382,995],[2383,991],[2383,987],[2375,974],[2365,949],[2360,944],[2348,937],[2339,906],[2323,895],[2318,889],[2319,882],[2330,865],[2331,860],[2329,855],[2315,846],[2313,840],[2313,836],[2319,823],[2319,819],[2318,815],[2314,811],[2294,801],[2290,793],[2271,774],[2269,770],[2272,747],[2276,734],[2276,711],[2264,679],[2251,661],[2235,659],[2229,656],[2225,645],[2215,632],[2215,627],[2216,623],[2235,604],[2239,595],[2240,590],[2238,586],[2227,569],[2226,563],[2228,553],[2243,522]],
        coaster: [[2374,554],[2362,549],[2350,546],[2342,532],[2335,518],[2331,503],[2321,492]],
      },
    },
    snowbird: {
      tagline: 'Steep and deep in the Wasatch',
      place: 'Little Cottonwood Canyon, Utah',
      stats: { vertical: 3240, trails: 171, lifts: 14, summit: 11000 }, // 171 = named runs in this game (the four level counts on the card add up to it); published: 149 runs, vertical from the Baby Thunder base; 149 runs as listed by onthesnow.com, whose split 8/26/66 % is the resort's own
      // over the canyon north-west of the village, looking south-south-east: Gad Valley right, Peruvian Gulch left, Hidden Peak in the middle
      overview: { tx: 1900, tz: 1700, ty: 2620, dirX: -0.472, dirZ: -0.8816, rise: 0.225, near: 1890, far: 2000,
        pts: [[2779, 2774], [905, 899], [1925, 547], [3264, 2290], [1888, 3235]] },
      tour: [
        [1560, 330, 90, 1850, 560, 'The village'],
        [1800, 400, 60, 1930, 640, 'The village'],
        [1890, 640, 70, 2150, 1270, 'Up the tram line'],
        [2080, 1090, 120, 2400, 1860, 'Up the tram line'],
        [2330, 1690, 150, 2700, 2580, 'Up the tram line'],
        [2560, 2250, 170, 2779, 2774, 'Up the tram line'],
        [2700, 2590, 110, 2790, 2790, 'Hidden Peak'],
        [2870, 2760, 70, 2600, 2600, 'Hidden Peak'],
        [2740, 2860, 80, 2450, 2350, 'The Cirque'],
        [2560, 2560, 60, 2350, 1950, 'The Cirque'],
        [2390, 2200, 90, 2900, 2200, 'The Cirque'],
        [2700, 2050, 190, 3150, 2450, 'Over the ridge'],
        [3060, 2450, 160, 3400, 3000, 'Mineral Basin'],
        [3350, 2900, 110, 3640, 3200, 'Mineral Basin'],
        [3500, 3330, 110, 2900, 3000, 'Mineral Basin'],
        [2950, 3250, 230, 2600, 2900, 'Mineral Basin'],
        [2560, 3060, 170, 1900, 2700, 'Little Cloud'],
        [2050, 2800, 90, 1600, 2300, 'Gad Valley'],
        [1720, 2380, 70, 1500, 1800, 'Gad Valley'],
        [1560, 1800, 70, 1250, 1300, 'Gad Valley'],
        [1280, 1330, 70, 920, 890, 'Creekside'],
        [980, 760, 110, 1300, 1300, 'Creekside'],
        [900, 420, 330, 1900, 1700, 'The whole mountain'],
        [1300, 150, 420, 2100, 1900, 'The whole mountain'],
      ],
      tourSpeed: 70,
      start: { lift: 'Peruvian', x: 1908, z: 558, yaw: 2.45, label: 'Snowbird Center' },
      bases: [
        { name: 'Snowbird Center', x: 1908, z: 558, yaw: 2.45 },
        { name: 'Aerial Tram', x: 1853.5, z: 535, yaw: 2.8 },
        { name: 'Creekside', x: 916, z: 878, yaw: 2.3 },
        { name: 'Hidden Peak', x: 2766, z: 2788, yaw: -0.45 },
        { name: 'Mineral Basin', x: 3652, z: 3222, yaw: -1.18 },
      ],
      // makers and years: skiresort.com and liftblog. Speeds and paint are estimates; spacing follows from the riders per hour (work/sb/research/lifts.md)
      lifts: {
        'Gadzoom': { speed: 5.08, detachable: true, spacing: 28.1, paint: '#aab0b4', terminal: 'modern', maker: 'Garaventa CTEC', year: 1997 },
        'Gad 2': { speed: 5.08, detachable: true, spacing: 40.6, paint: '#aab0b4', terminal: 'modern', maker: 'Doppelmayr', year: 2013 },
        'Little Cloud': { speed: 5.08, detachable: true, spacing: 40.6, paint: '#aab0b4', terminal: 'modern', maker: 'Doppelmayr', year: 2012 },
        'Peruvian': { speed: 5.08, detachable: true, spacing: 39.5, paint: '#aab0b4', terminal: 'modern', maker: 'Doppelmayr CTEC', year: 2006, drive: 'top' },
        'Mineral Basin': { speed: 5.08, detachable: true, spacing: 33.3, paint: '#aab0b4', terminal: 'modern', maker: 'Garaventa CTEC', year: 1999 },
        'Baldy': { speed: 5.08, detachable: true, spacing: 45.7, paint: '#aab0b4', terminal: 'modern', maker: 'Garaventa CTEC', year: 2001 },
        'Mid-Gad': { speed: 2.3, detachable: false, spacing: 15.1, paint: '#aab0b4', midway: { x: 1430, z: 1500, name: 'Midway Unloading' }, terminal: 'classic', maker: 'Doppelmayr', year: 1980 },
        'Wilbere': { speed: 2.2, detachable: false, spacing: 17.6, paint: '#aab0b4', terminal: 'classic', maker: 'Doppelmayr', year: 2024, drive: 'top' },
        'Baby Thunder': { speed: 2.3, detachable: false, spacing: 13.8, paint: '#aab0b4', terminal: 'classic', maker: 'Doppelmayr', year: 1995 },
        'Chickadee': { speed: 1.8, detachable: false, spacing: 16.2, paint: '#aab0b4', terminal: 'classic', maker: 'Skytrac', year: 2026, drive: 'top' },
        'Aerial Tram': { speed: 10, detachable: false, seats: 125, cabins: ['#c0262d', '#1f4f9c'], ride: 420, maker: 'Garaventa', year: 1971 },
        'Peruvian Tunnel': { speed: 0.75, detachable: false, oneWay: true, maker: 'Sunkid', year: 2006 },
        'Chickadee Conveyor': { speed: 0.7, detachable: false },
        'Thunder Tube': { speed: 0.7, detachable: false, covered: true },
      },
      night: { lamps: false }, // no night skiing here
      snowmaking: 'fan', // a little, low on the hill only
      // the sun of 40.6 N in the middle of March, two hours after noon: it reaches over the ridges into the north-facing gulches
      light: { dayAz: 222, dayEl: 37, duskAz: 254, duskEl: 7 },
      zones: ['Peruvian Gulch', 'Gad Valley', 'Mineral Basin', 'Village'],
      groups: [
        { title: 'Peruvian Gulch', trails: ['Lower Who Dunnit', "Chip's Bypass", 'Cliff Access', 'Condo Bypass', 'Hot Lips Gully', 'Hubba Bubba', "Lower Chip's Run", "Middle Chip's Run", 'Phone 3 Road', 'Rothman Way', "Upper Chip's Run", 'Who Dunnit', 'Adager', 'Blackjack Gully', 'Blackjack Traverse', "Chip's Face", 'Cirque Traverse', "Glen's", 'Hot Foot Gully', 'Jack Dog', 'Lightning Tree Gully', 'Lower Cirque', 'Lower Mach Schnell', 'Lower Primrose Path', 'Lower Silver Fox', 'Lower Willows', 'Middle Cirque', "Middle Men's", 'Oh My God', 'Old Same Place', 'Phone 3 Shot', 'Primrose Split', 'Route 4 Gully', 'The Back Door', 'Upper Primrose Path', 'Westward Ho', 'Who Cares', 'Willows', 'Center of Gravity', "Dalton's Draw", 'Fields of Glory', 'Great Scott', 'Gun Towers', 'High Baldy Traverse', 'Keyhole Chute', 'Mid-Baldy Traverse', 'Route 2 Cliffs', 'Thanks for the Memories', 'The Keyhole', 'Tower 3', 'Upper Cirque', 'Upper Mach Schnell', 'Upper Silver Fox', 'Venus Line', 'West Baldy'] },
        { title: 'Gad Valley', trails: ['Alice Avenue', 'Bass Highway', 'Creek Road', 'Easy Street', 'Lower Emma', 'Middle Emma', "Miner's Road", "Mini Miner's Camp", 'Thunder Junction', 'West 2nd Short', 'West 2nd South', 'West 2nd South Long', 'Bananas', 'Bicarbonate Gully', 'Bluebell', "Bryce's Run", 'Cat Crew Cutoff', 'Elbow Proper', 'Election', 'Fields Cutoff', 'Lazy Susan', 'Lower Bassackwards', 'Lowest Bassackwards', "Madam Annie's", 'Middle Bassackwards', 'Regulator Gully', "Roger's Run", 'Tiny Tiger', 'Upper Bassackwards', 'Upper Big Emma', 'West 2nd South On-Ramp', 'Wilbere Cutoff', 'Wilbere Ridge', 'Bass Benches', 'Black Forest', 'Blue Angel', "Bonar's Pass", 'Carbonate', 'Come From Behind Gully', 'Fluffy Bunny', 'Gad 2 Return', 'Gad Gully', 'Gadzooks', 'Goblin Gully', "Harper's Ferry", "Harper's Ferry East", "Hoop's", 'Knucklehead Traverse', 'Low Saddle', 'Lower Tiger Tail', 'Mark Malu Fork', 'Middle Tiger Tail', 'Mozzarella Bowl', 'Old Hollywood', 'Old Ladies', 'Pucker Brush', 'Red Lens Line', 'Regulator Johnson', 'Road to Provo', 'S.T.H.', 'Shireen', 'Sneaky Pete', "Ted's Bowl", 'The Fin', 'Thunder Alley', 'Tricep', 'Upper Tiger Tail', 'Barry Barry Steep', "Binx's Bumper", 'Boundary Bowl', 'Defiance Ledge', 'Exit Gully', 'Figure 8 Bowl', 'Gad Chutes', 'Get Serious Chute #1', 'Get Serious Chute #2', 'Get Serious Chute #3', 'High Saddle', 'Jones Avenue', 'Mushroom Land', 'Organ Grinder', 'Pipeline Bowl', 'Rasta Chutes', 'Restaurant Roll', 'Temptation Chutes', 'Thunder Bowl', 'White Rabbit', 'Wilbere Bowl', "Wilma's"] },
        { title: 'Mineral Basin', trails: ['Bassanova', "Bird's Nest", "Chip's Access", 'Claim Jumper', "Junior's Powder Paradise", 'Luckey Boy', 'Lupine Loop', 'Path to Paradise', 'White Diamonds', '49er Gully', 'Blue By You', 'Bookends Traverse', 'Chamonix Bowl', 'Double Down', 'High Stakes', 'Lone Star', 'Nash Flora Lode', 'Not Quite Corn', 'Silver Dipper', 'Ski Patrol Gully', 'Split Rock Gully', 'Tail Feathers', 'Alimony Chutes', 'Altar Bowl', 'Bookends Bowl', 'Bookmark Gully', 'Chamonix Chutes', 'Fossil Chutes', 'Gheen Gully', 'Limber Pines', "Livin' the Dream", 'Niagara', "Richie's Run", 'The Endoras'] },
        { title: 'Village', trails: ['Chickadee', 'Chickadee Chutes'] },
      ],
    },
  };
})();
