export namespace model {
	
	export class CausalEdge {
	    from: number;
	    to: number;
	    time: number;
	    category: string;
	
	    static createFrom(source: any = {}) {
	        return new CausalEdge(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.from = source["from"];
	        this.to = source["to"];
	        this.time = source["time"];
	        this.category = source["category"];
	    }
	}
	export class Event {
	    time: number;
	    kind: string;
	    goId: number;
	    state?: string;
	    proc: number;
	    by?: number;
	    reason?: string;
	    site?: number;
	    bySite?: number;
	    object?: number;
	    op?: string;
	    byOp?: string;
	
	    static createFrom(source: any = {}) {
	        return new Event(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.time = source["time"];
	        this.kind = source["kind"];
	        this.goId = source["goId"];
	        this.state = source["state"];
	        this.proc = source["proc"];
	        this.by = source["by"];
	        this.reason = source["reason"];
	        this.site = source["site"];
	        this.bySite = source["bySite"];
	        this.object = source["object"];
	        this.op = source["op"];
	        this.byOp = source["byOp"];
	    }
	}
	export class Frame {
	    func: string;
	    file: string;
	    line: number;
	
	    static createFrom(source: any = {}) {
	        return new Frame(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.func = source["func"];
	        this.file = source["file"];
	        this.line = source["line"];
	    }
	}
	export class Region {
	    start: number;
	    end: number;
	    name: string;
	    depth: number;
	    task: number;
	
	    static createFrom(source: any = {}) {
	        return new Region(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.start = source["start"];
	        this.end = source["end"];
	        this.name = source["name"];
	        this.depth = source["depth"];
	        this.task = source["task"];
	    }
	}
	export class Interval {
	    start: number;
	    end: number;
	    state: string;
	    blockReason?: string;
	
	    static createFrom(source: any = {}) {
	        return new Interval(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.start = source["start"];
	        this.end = source["end"];
	        this.state = source["state"];
	        this.blockReason = source["blockReason"];
	    }
	}
	export class Goroutine {
	    id: number;
	    name: string;
	    parent?: number;
	    createdAt: number;
	    endedAt: number;
	    intervals: Interval[];
	    regions?: Region[];
	
	    static createFrom(source: any = {}) {
	        return new Goroutine(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.name = source["name"];
	        this.parent = source["parent"];
	        this.createdAt = source["createdAt"];
	        this.endedAt = source["endedAt"];
	        this.intervals = this.convertValues(source["intervals"], Interval);
	        this.regions = this.convertValues(source["regions"], Region);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	
	export class Log {
	    time: number;
	    goId: number;
	    category: string;
	    message: string;
	    task: number;
	
	    static createFrom(source: any = {}) {
	        return new Log(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.time = source["time"];
	        this.goId = source["goId"];
	        this.category = source["category"];
	        this.message = source["message"];
	        this.task = source["task"];
	    }
	}
	
	export class SyncObject {
	    kind: string;
	    name: string;
	
	    static createFrom(source: any = {}) {
	        return new SyncObject(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.kind = source["kind"];
	        this.name = source["name"];
	    }
	}
	export class Task {
	    id: number;
	    parent: number;
	    name: string;
	    start: number;
	    end: number;
	
	    static createFrom(source: any = {}) {
	        return new Task(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.parent = source["parent"];
	        this.name = source["name"];
	        this.start = source["start"];
	        this.end = source["end"];
	    }
	}
	export class TraceSummary {
	    startTime: number;
	    endTime: number;
	    goroutines: Goroutine[];
	    edges: CausalEdge[];
	    logs?: Log[];
	    tasks?: Task[];
	    procs: number;
	    events: Event[];
	    sites: Frame[];
	    objects?: SyncObject[];
	
	    static createFrom(source: any = {}) {
	        return new TraceSummary(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.startTime = source["startTime"];
	        this.endTime = source["endTime"];
	        this.goroutines = this.convertValues(source["goroutines"], Goroutine);
	        this.edges = this.convertValues(source["edges"], CausalEdge);
	        this.logs = this.convertValues(source["logs"], Log);
	        this.tasks = this.convertValues(source["tasks"], Task);
	        this.procs = source["procs"];
	        this.events = this.convertValues(source["events"], Event);
	        this.sites = this.convertValues(source["sites"], Frame);
	        this.objects = this.convertValues(source["objects"], SyncObject);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}

}

