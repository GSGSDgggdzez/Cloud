export const manifest = (() => {
function __memo(fn) {
	let value;
	return () => value ??= (value = fn());
}

return {
	app_dir: "_app",
	app_path: "_app",
	assets: new Set([".nojekyll","favicon.svg"]),
	mime_types: {".svg":"image/svg+xml"},
	client: {start:"_app/immutable/entry/start.5gCoJEq4.js",app:"_app/immutable/entry/app.Ca4Vi6cs.js",imports:["_app/immutable/entry/start.5gCoJEq4.js","_app/immutable/entry/payload.DSmR2FwN.js","_app/immutable/chunks/Tajvzt7p.js","_app/immutable/chunks/B4Uze4CX.js","_app/immutable/chunks/PWcFfM3J.js","_app/immutable/chunks/C1vdJuY7.js","_app/immutable/entry/app.Ca4Vi6cs.js"],stylesheets:[],fonts:[],uses_env_dynamic_public:false},
	
	nodes: [
		__memo(() => import('./nodes/0.js')),
		__memo(() => import('./nodes/1.js')),
		__memo(() => import('./nodes/2.js'))
	],
	remotes: {
		
	},
	routes: [
		{
			id: "/",
			pattern: /^\/$/,
			params: [],
			page: { layouts: [0,], errors: [1,], leaf: 2 },
			endpoint: null
		}
	],
	prerendered_routes: new Set([]),
	matchers: async () => {
		return {};
	},
	server_assets: {}
}
})();
