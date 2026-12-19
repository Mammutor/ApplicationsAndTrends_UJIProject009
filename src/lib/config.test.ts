import { describe, expect, it } from 'vitest';
import { getConfigIssues, normalizeLayerUrl, parseConfig } from './config';

describe('parseConfig', () => {
  it('defaults to demo mode', () => {
    const c = parseConfig({});
    expect(c.dataMode).toBe('demo');
    expect(c.managerDemoPasscode).toBe('baghdad');
    expect(c.isDefaultPasscode).toBe(true);
    expect(c.defaultBasemap).toBe('light');
    expect(c.refreshIntervalSec).toBe(120);
  });
  it('switches to arcgis automatically when the public layer is configured', () => {
    const c = parseConfig({ ARCGIS_PUBLIC_LAYER_URL: 'https://services.arcgis.com/x/arcgis/rest/services/v/FeatureServer/' });
    expect(c.dataMode).toBe('arcgis');
    expect(c.arcgis.publicLayerUrl).toBe('https://services.arcgis.com/x/arcgis/rest/services/v/FeatureServer/0');
  });
  it('explicit DATA_MODE=demo wins, runtime beats VITE_ env', () => {
    const c = parseConfig({ DATA_MODE: 'demo', ARCGIS_PUBLIC_LAYER_URL: 'https://a/FeatureServer/0' }, { VITE_DATA_MODE: 'arcgis' });
    expect(c.dataMode).toBe('demo');
    expect(parseConfig({}, { VITE_MANAGER_DEMO_PASSCODE: 'x' }).managerDemoPasscode).toBe('x');
  });
  it('normalizes layer urls', () => {
    expect(normalizeLayerUrl(' https://h/FeatureServer/2/query?where=1=1 ')).toBe('https://h/FeatureServer/2');
    expect(normalizeLayerUrl('')).toBe('');
  });
  it('reports missing arcgis urls', () => {
    const issues = getConfigIssues(parseConfig({ DATA_MODE: 'arcgis' }));
    expect(issues.length).toBe(3);
  });
});
