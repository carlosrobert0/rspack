import { iconA } from './src/lazy-barrel';

it('should preserve barrel boundary for unmocked entry when setup mocks it', () => {
	expect(iconA).toBe('real-iconA');
});
