class XMLHttpRequest {
    #xhr;
    #onerrorCb;
    #onloadCb;
    #onloadendCb;

    constructor() {
        this.#xhr = new window.XMLHttpRequest();
    }

    open(method, url, async, user, password) {
        this.#xhr.open(method, url, true, user, password);
    }

    setRequestHeader(header, value)  {
        this.#xhr.setRequestHeader(header, value);
    }

    async send(data) {
        try {
            await (new Promise((resolve, reject) => {
                this.#xhr.onloadend = resolve;
                this.#xhr.onerror = reject;
                this.#xhr.onabort = reject;
                this.#xhr.ontimeout = reject;
                this.#xhr.send(data);
            }));
            await this.#onloadCb?.();
        } catch (error) {
            console.error("Imagus XMLHttpRequest:", error);
            try {
                await this.#onerrorCb?.(error);
            } catch (error) {
                console.error("Imagus XMLHttpRequest:", error);
            }
        } finally {
            try {
                await this.#onloadendCb?.();
            } catch (error) {
                console.error("Imagus XMLHttpRequest:", error);
            }
        }
        this.#onerrorCb = this.#onloadCb = this.#onloadendCb = undefined;
    }

    set onerror(callback) { this.#onerrorCb = callback }
    set onload(callback) { this.#onloadCb = callback }
    set onloadend(callback) { this.#onloadendCb = callback }

    set timeout(value) { this.#xhr.timeout = value }
    set withCredentials(value) { this.#xhr.withCredentials = value }

    get status() { return this.#xhr.status }
    get statusText() { return this.#xhr.statusText }
    get readyState() { return this.#xhr.readyState }
    get response() { return this.#xhr.response }
    get responseType() { return this.#xhr.responseType }
    get responseText() { return this.#xhr.responseText }
    get responseXML() { return this.#xhr.responseXML }
}

// add Array function mapAsync that accept an async callback and returns a Promise
Array.prototype.mapAsync = async function(callback) {
    return Promise.all(this.map(callback));
};

// same for forEach
Array.prototype.forEachAsync = async function(callback) {
    await Promise.all(this.map(callback));
};

/* ------------------------------- */

