import './topPure.js';
export const lazyReq = () => require('./topPure.js');
export const readWrappedTop = () => require('./pureWrap.js').readWrappedTop();
