function transformToAsync(code) {
    const asyncFuncNames = new Set();
    let transformed = code;
    let changed = true;
    let iterations = 0;

    // Helper: walk AST nodes keeping track of parent and closest enclosing function
    function walk(node, visitor, parent = null, currentFunc = null) {
        if (!node || typeof node !== "object") return;

        const isFunc =
            node.type === "FunctionDeclaration" ||
            node.type === "FunctionExpression" ||
            node.type === "ArrowFunctionExpression";

        // If this node is a function, it becomes the enclosing function for its children
        const enclosing = isFunc ? node : currentFunc;

        visitor(node, parent, currentFunc);

        for (const key of Object.keys(node)) {
            if (key === "parent") continue;
            const child = node[key];
            if (Array.isArray(child)) {
                for (const c of child) walk(c, visitor, node, enclosing);
            } else if (child && typeof child === "object" && child.type) {
                walk(child, visitor, node, enclosing);
            }
        }
    }

    while (changed && iterations++ < 20) {
        changed = false;

        // 1. Parse AST with Acorn
        let ast = acorn.parse(transformed, {
            ecmaVersion: "latest",
            sourceType: "module",
            allowAwaitOutsideFunction: true,
            allowReturnOutsideFunction: true,
            ranges: true
        });

        // Collect string edits: [{ start, end, replacement }]
        const edits = [];
        const funcsToMakeAsync = new Set();

        // Helper: when introducing an `await`, ensure the enclosing function is made async in this same pass
        function makeEnclosingAsync(enclosingFunc) {
            if (enclosingFunc && !enclosingFunc.async && !funcsToMakeAsync.has(enclosingFunc)) {
                funcsToMakeAsync.add(enclosingFunc);

                // Insert `async ` before the function
                edits.push({
                    start: enclosingFunc.start,
                    end: enclosingFunc.start,
                    replacement: "async "
                });

                // Record name so callers can be awaited in the next iteration
                if (enclosingFunc.id?.name) {
                    asyncFuncNames.add(enclosingFunc.id.name);
                } else if (enclosingFunc._varName) {
                    asyncFuncNames.add(enclosingFunc._varName);
                }
            }
        }

        // 2. Walk AST to find targets
        walk(ast, (node, parent, enclosingFunc) => {
            // Track variable names assigned to anonymous functions for caller detection: const foo = () => {}
            if (
                parent?.type === "VariableDeclarator" &&
                parent.id?.type === "Identifier" &&
                (node.type === "FunctionExpression" || node.type === "ArrowFunctionExpression")
            ) {
                node._varName = parent.id.name;
            }

            // A. Convert `X.send(...)` to `(await X.send(...))`, exclude Port.send()
            if (
                node.type === "CallExpression" &&
                node.callee.type === "MemberExpression" &&
                node.callee.property.name === "send" &&
                !(node.callee.object.type === "Identifier" && node.callee.object.name === "Port") &&
                parent?.type !== "AwaitExpression"
            ) {
                edits.push({
                    start: node.start,
                    end: node.end,
                    replacement: `await ${transformed.slice(node.start, node.end)}`
                });
                makeEnclosingAsync(enclosingFunc);
                return;
            }

            // B. Convert .map() and .forEach() with async callbacks to (await .mapAsync()) / (await .forEachAsync())
            if (
                node.type === "CallExpression" &&
                node.callee.type === "MemberExpression" &&
                ["map", "forEach"].includes(node.callee.property.name)
            ) {
                const arg = node.arguments[0];
                const isAsyncCallback =
                    (arg && (arg.type === "ArrowFunctionExpression" || arg.type === "FunctionExpression") && (arg.async || funcsToMakeAsync.has(arg))) ||
                    (arg && arg.type === "Identifier" && asyncFuncNames.has(arg.name));

                if (isAsyncCallback) {
                    const method = node.callee.property.name;
                    const methodStart = node.callee.property.start;
                    const methodEnd = node.callee.property.end;

                    const newCall = transformed.slice(node.start, methodStart) +
                                    `${method}Async` +
                                    transformed.slice(methodEnd, node.end);

                    if (parent?.type !== "AwaitExpression") {
                        edits.push({
                            start: node.start,
                            end: node.end,
                            replacement: `(await ${newCall})`
                        });
                        makeEnclosingAsync(enclosingFunc);
                    }
                    return;
                }
            }

            // C. Convert calls to known async functions to `(await func(...))`
            if (
                node.type === "CallExpression" &&
                node.callee.type === "Identifier" &&
                asyncFuncNames.has(node.callee.name) &&
                parent?.type !== "AwaitExpression"
            ) {
                edits.push({
                    start: node.start,
                    end: node.end,
                    replacement: `(await ${transformed.slice(node.start, node.end)})`
                });
                makeEnclosingAsync(enclosingFunc);
                return;
            }
        });

        // 3. Apply edits from back-to-front so offsets don't shift
        if (edits.length > 0) {
            edits.sort((a, b) => b.start - a.start);
            // Deduplicate overlapping edits if any
            let lastStart = Infinity;
            for (const edit of edits) {
                if (edit.end <= lastStart) {
                    transformed = transformed.slice(0, edit.start) + edit.replacement + transformed.slice(edit.end);
                    lastStart = edit.start;
                    changed = true;
                }
            }
        }
    }

    return transformed;
}
