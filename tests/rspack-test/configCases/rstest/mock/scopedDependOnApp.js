import { iconA } from './src/lazy-barrel';

it('should observe dependOn base mock through preserved barrel', () => {
	expect(iconA).toBe('setup-mocked');
});
