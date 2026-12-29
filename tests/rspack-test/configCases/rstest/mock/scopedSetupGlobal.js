rs.mock('./src/lazy-barrel', () => ({ iconA: 'setup-mocked' }));

export const loadSetupComp = () => import('./src/scoped-mock/setupComp.js');

it('should execute setup entry with global mock and dynamic import', () => {
	expect(typeof loadSetupComp).toBe('function');
});
