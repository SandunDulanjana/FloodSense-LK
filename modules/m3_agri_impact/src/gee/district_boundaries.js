var districts = ee.FeatureCollection('FAO/GAUL/2015/level2')
  .filter(ee.Filter.eq('ADM0_NAME', 'Sri Lanka'))
  .filter(ee.Filter.inList('ADM2_NAME', ['Colombo', 'Gampaha', 'Kalutara', 'Ratnapura']))
  .select(['ADM2_NAME']);

Map.centerObject(districts, 8);
Map.addLayer(districts, {}, 'Districts');
print('Districts found (should be 4):', districts.size());

Export.table.toDrive({
  collection: districts,
  description: 'M3_district_boundaries_GAUL',
  fileFormat: 'GeoJSON'
});