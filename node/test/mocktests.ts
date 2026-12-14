// Copyright (c) Microsoft. All rights reserved.
// Licensed under the MIT license. See LICENSE file in the project root for full license information.

import assert = require('assert');
import * as mt from '../_build/mock-task';
import * as mtm from '../_build/mock-test';
import * as mtr from '../_build/mock-toolrunner';
import * as ma from '../_build/mock-answer';
import * as tl from '../_build/task';

import ncp = require('child_process');
import fs = require('fs');
import http = require('http');
import os = require('os');
import path = require('path');
import semver = require('semver');
import stream = require('stream');
import testutil = require('./testutil');

describe('Mock Tests', function () {

    before(function (done) {
        try {
            testutil.initialize();
        }
        catch (err) {
            assert.fail('Failed to load task lib: ' + err.message);
        }
        done();
    });

    after(function () {

    });

    // Verify mock-task exports all the exported functions exported by task. If a task-lib function isn't mocked,
    // it's difficult to use in a task with unit tests.
    it('mock-task exports every function in task', (done) => {
        for (let memberName of Object.keys(tl)) {
            const member = tl[memberName];

            if (typeof member === 'function') {
                const mockMember = mt[memberName];
                if (!mockMember || typeof mockMember !== typeof member) {
                    assert.fail(`mock-task missing function exported by task: "${memberName}"`);
                }
            }
        }

        done();
    });

    it('task and mock-task export the immutable default VSO allowlist', () => {
        assert.strictEqual(mt.defaultAllowedVsoCommands, tl.defaultAllowedVsoCommands);
        assert.deepStrictEqual(tl.defaultAllowedVsoCommands, ['task.debug', 'task.setprogress']);
        assert(Object.isFrozen(tl.defaultAllowedVsoCommands));
    });

    it('task and mock-task expose friendly wrappers without exposing the raw filter', () => {
        for (const taskLib of [tl, mt]) {
            assert.strictEqual(Object.keys(taskLib).indexOf('filterExternalOutput'), -1);

            const destination = new stream.PassThrough();
            let output = '';
            destination.on('data', (chunk) => { output += chunk.toString('utf8'); });
            taskLib.writeExternalOutput('a ##vso[task.complete]b', {
                source: 'repository',
                destination
            });
            assert.strictEqual(output, 'a ##_vso[task.complete]b');
        }
    });

    it('task and mock-task filter external messages before using existing log APIs', () => {
        for (const taskLib of [tl, mt]) {
            const stdStream = testutil.createStringStream();
            tl.setStdStream(stdStream);

            taskLib.debugExternalOutput('a ##vso[task.complete]b', { source: 'remote' });
            taskLib.warningExternalOutput('a ##vso[task.complete]b', { source: 'remote' });
            taskLib.errorExternalOutput('a ##vso[task.complete]b', { source: 'remote' });

            assert.strictEqual(stdStream.getContents(), testutil.buildOutput([
                '##vso[task.debug]a ##_vso[task.complete]b',
                '##vso[task.issue type=warning;source=TaskInternal;]a ##_vso[task.complete]b',
                '##vso[task.issue type=error;source=TaskInternal;]a ##_vso[task.complete]b'
            ]));
        }
    });

    it('Mocks which and returns path on exists', (done) => {
        var a: ma.TaskLibAnswers = <ma.TaskLibAnswers>{
            "which": {
                "foo": "/bar/baz"
            }
        };

        mt.setAnswers(a);
        assert.equal(mt.which('foo'), '/bar/baz');

        done();
    })
    it('Mock which and returns null on not exist', (done) => {
        var a: ma.TaskLibAnswers = <ma.TaskLibAnswers>{
            "which": {
                "foo": "/bar/baz"
            }
        };

        mt.setAnswers(a);
        assert.equal(mt.which('foo2'), null);

        done();
    })
    it('Mocks exist and returns true on exists', (done) => {
        var a: ma.TaskLibAnswers = <ma.TaskLibAnswers>{
            "exist": {
                "/foo/bar": true
            }
        };

        mt.setAnswers(a);
        assert(mt.exist('/foo/bar'));

        done();
    })
    it('Mocks exist and returns false on not exists', (done) => {
        var a: ma.TaskLibAnswers = <ma.TaskLibAnswers>{
            "exist": {
                "/foo/bar": true
            }
        };

        mt.setAnswers(a);
        assert.equal(mt.exist('/foo/bar2'), false);

        done();
    })
    it('Mocks CheckPath with Success', (done) => {
        var a: ma.TaskLibAnswers = <ma.TaskLibAnswers>{
            "checkPath": {
                "/foo/bar": true
            }
        };

        mt.setAnswers(a);
        mt.checkPath('/foo/bar', 'bar');

        done();
    })
    it('Mock CheckPath Throws', (done) => {
        var a: ma.TaskLibAnswers = <ma.TaskLibAnswers>{
            "checkPath": {
                "/foo/bar": false
            }
        };

        mt.setAnswers(a);
        assert.throws(() => { mt.checkPath('/foo/bar', 'bar')});

        done();
    })

    it('match not mocked', (done) => {
        let actual: string[] = (mt as any).match(
            [
                '/foo',
                '/bar',
                '/baz',
            ],
            '/ba[rz]');
        assert.deepEqual(actual, [ '/bar', '/baz' ]);

        done();
    })

    it('filter not mocked', (done) => {
        let list = [
            '/foo',
            '/bar',
            '/baz',
        ];
        let actual: string[] = list.filter((mt as any).filter('/ba[rz]'));
        assert.deepEqual(actual, [ '/bar', '/baz' ]);

        done();
    })

    it('Mocks findMatch results', (done) => {
        var a: ma.TaskLibAnswers = <ma.TaskLibAnswers>{
            "findMatch": {
                "/ba[rz]": [
                    "/bar",
                    "/baz",
                ]
            }
        };

        mt.setAnswers(a);
        var matches: string[] = mt.findMatch('/default-root', '/ba[rz]');
        assert.deepEqual(matches, [ '/bar', '/baz' ]);

        done();
    })

    it('Mock loc returns key', (done) => {
        let actual = mt.loc('STR_KEY');
        assert.equal(actual, 'loc_mock_STR_KEY');
        done();
    })

    it('Mock loc returns key and args', (done) => {
        let actual = mt.loc('STR_KEY', false, 2, 'three');
        assert.equal(actual, 'loc_mock_STR_KEY false 2 three');
        done();
    })

    it('Mock returns toolRunner', (done) => {
        let tool = mt.tool('atool');
        assert(tool, "tool should not be null");

        done();
    })

    it('Mock toolRunner returns success code', async () => {
        var a: ma.TaskLibAnswers = <ma.TaskLibAnswers>{
            "exec": {
                "/usr/local/bin/atool --arg foo": {
                    "code": 0,
                    "stdout": "atool output here",
                    "stderr": "atool with this stderr output"
                }
            }
        };

        mt.setAnswers(a);

        let tool: mtr.ToolRunner = mt.tool('/usr/local/bin/atool');
        tool.arg('--arg');
        tool.arg('foo');
        let rc: number = await tool.exec(<mtr.IExecOptions>{});

        assert(tool, "tool should not be null");
        assert(rc == 0, "rc is 0");
    })

    it('Mock toolRunner filters displayed async external output', async () => {
        const command = '/usr/local/bin/atool';
        mtr.setAnswers(<ma.TaskLibAnswers>{
            exec: {
                [command]: { code: 0, stdout: 'a ##vso[task.complete]b' }
            }
        });

        const output = new stream.PassThrough();
        let displayed = '';
        output.on('data', (chunk) => { displayed += chunk.toString('utf8'); });

        await new mtr.ToolRunner(command).execAsync({
            outStream: output,
            externalOutput: { source: 'childProcess' }
        });

        assert(displayed.includes('a ##_vso[task.complete]b'));
        assert(!displayed.includes('a ##vso[task.complete]b'));
    });

    it('Mock toolRunner filters displayed sync external output but returns raw output', () => {
        const command = '/usr/local/bin/atool';
        const rawOutput = 'a ##vso[task.complete]b';
        mtr.setAnswers(<ma.TaskLibAnswers>{
            exec: {
                [command]: { code: 0, stdout: rawOutput }
            }
        });

        const output = new stream.PassThrough();
        let displayed = '';
        output.on('data', (chunk) => { displayed += chunk.toString('utf8'); });

        const result = new mtr.ToolRunner(command).execSync({
            outStream: output,
            externalOutput: { source: 'childProcess' }
        });

        assert.strictEqual(result.stdout, rawOutput);
        assert(displayed.includes('a ##_vso[task.complete]b'));
        assert(!displayed.includes('a ##vso[task.complete]b'));
    });

    it('Mock toolRunner returns correct output', async () => {
        const expectedStdout = "atool output here" + os.EOL + "abc";
        const expectedStderr = "atool with this stderr output" + os.EOL + "def";
        var a: ma.TaskLibAnswers = <ma.TaskLibAnswers>{
            "exec": {
                "/usr/local/bin/atool --arg foo": {
                    "code": 0,
                    "stdout": expectedStdout,
                    "stderr": expectedStderr
                }
            }
        };

        mt.setAnswers(a);

        let tool: mtr.ToolRunner = mt.tool('/usr/local/bin/atool');
        tool.arg('--arg');
        tool.arg('foo');

        let firstStdline = true;
        let firstErrline = true;
        let numStdLineCalls = 0;
        let numStdErrCalls = 0;
        tool.on('stdout', (out) => {
            assert.equal(expectedStdout, out);
        });
        tool.on('stderr', (out) => {
            assert.equal(expectedStderr, out);
        });
        tool.on('stdline', (out) => {
            numStdLineCalls += 1;
            if (firstStdline) {
                assert.equal("atool output here", out);
                firstStdline = false;
            }
            else {
                assert.equal("abc", out);
            }
        });
        tool.on('errline', (out) => {
            numStdErrCalls += 1;
            if (firstErrline) {
                assert.equal("atool with this stderr output", out);
                firstErrline = false;
            }
            else {
                assert.equal("def", out);
            }
        });
        await tool.exec(<mtr.IExecOptions>{});

        assert.equal(numStdLineCalls, 2);
        assert.equal(numStdErrCalls, 2);
    })

    it('Mock toolRunner returns correct output when ending on EOL', async () => {
        const expectedStdout = os.EOL;
        const expectedStderr = os.EOL;
        var a: ma.TaskLibAnswers = <ma.TaskLibAnswers>{
            "exec": {
                "/usr/local/bin/atool --arg foo": {
                    "code": 0,
                    "stdout": expectedStdout,
                    "stderr": expectedStderr
                }
            }
        };

        mt.setAnswers(a);

        let tool: mtr.ToolRunner = mt.tool('/usr/local/bin/atool');
        tool.arg('--arg');
        tool.arg('foo');
        let numStdLineCalls = 0;
        let numStdErrCalls = 0;
        tool.on('stdout', (out) => {
            assert.equal(expectedStdout, out);
        });
        tool.on('stderr', (out) => {
            assert.equal(expectedStderr, out);
        });
        tool.on('stdline', (out) => {
            numStdLineCalls += 1;
            assert.equal("", out);
        });
        tool.on('errline', (out) => {
            numStdErrCalls += 1;
            assert.equal("", out);
        });
        await tool.exec(<mtr.IExecOptions>{});

        assert.equal(numStdLineCalls, 1);
        assert.equal(numStdErrCalls, 1);
    })

    it('MockTest handles node 6 tasks correctly', async function () {
        this.timeout(30000);
        const runner = new mtm.MockTestRunner(path.join(__dirname, 'fakeTasks', 'node6task', 'entry.js'));
        await runner.LoadAsync();
        const nodePath = runner.nodePath;
        assert(nodePath, 'node path should have been correctly set');
        const version = ncp.execSync(nodePath + ' -v').toString().trim();
        assert(semver.satisfies(version, '6.x'), 'Downloaded node version should be Node 6 instead of ' + version);
    })

    it('replaces an incomplete runtime download without following directory links', async function () {
        this.timeout(10000);
        const root = fs.mkdtempSync(path.join(testutil.getTestTemp(), 'node-download-'));
        const destination = path.join(root, 'nested', 'node');
        const outside = path.join(root, 'outside');
        fs.mkdirSync(path.join(destination, 'partial'), { recursive: true });
        fs.writeFileSync(path.join(destination, 'partial', 'stale'), 'stale');
        fs.mkdirSync(outside);
        fs.writeFileSync(path.join(outside, 'keep'), 'keep');
        testutil.createSymlinkDir(outside, path.join(destination, 'linked'));

        const server = http.createServer((request, response) => {
            switch (request.url) {
                case '/v-test/win-x64/node.exe':
                    response.end('downloaded node.exe');
                    break;
                case '/v-test/win-x64/node.lib':
                    response.end('downloaded node.lib');
                    break;
                default:
                    response.writeHead(404);
                    response.end();
            }
        });
        await new Promise<void>((resolve, reject) => {
            server.once('error', reject);
            server.listen(0, '127.0.0.1', resolve);
        });

        const originalUrl = process.env['TASK_NODE_URL'];
        const address = server.address();
        assert(address && typeof address !== 'string');
        process.env['TASK_NODE_URL'] = `http://127.0.0.1:${address.port}`;

        try {
            const runner = new mtm.MockTestRunner();
            runner['getPlatform'] = () => 'win32';
            const nodePath = await runner['downloadNode']('v-test', destination);

            assert.strictEqual(nodePath, path.join(destination, 'node.exe'));
            assert.strictEqual(fs.readFileSync(nodePath, 'utf8'), 'downloaded node.exe');
            assert.strictEqual(fs.readFileSync(path.join(destination, 'node.lib'), 'utf8'), 'downloaded node.lib');
            assert(!fs.existsSync(path.join(destination, 'partial')));
            assert.strictEqual(fs.readFileSync(path.join(outside, 'keep'), 'utf8'), 'keep');
            assert(fs.existsSync(destination + '.completed'));

            const invalidUrl = `${process.env['TASK_NODE_URL']}/${encodeURIComponent('<script>alert(1)</script>')}`;
            const unexpectedResponse = await new Promise<http.IncomingMessage>((resolve, reject) => {
                http.get(invalidUrl, resolve).on('error', reject);
            });
            let unexpectedBody = '';
            for await (const chunk of unexpectedResponse) {
                unexpectedBody += chunk.toString();
            }
            assert.strictEqual(unexpectedResponse.statusCode, 404);
            assert.strictEqual(unexpectedBody, '');
        } finally {
            if (originalUrl === undefined) {
                delete process.env['TASK_NODE_URL'];
            } else {
                process.env['TASK_NODE_URL'] = originalUrl;
            }
            await new Promise<void>((resolve, reject) => server.close(err => err ? reject(err) : resolve()));
            fs.rmSync(root, { recursive: true, force: true });
        }
    });

    it('cleans incomplete runtime downloads on older Node versions', async function () {
        const root = fs.mkdtempSync(path.join(testutil.getTestTemp(), 'legacy-download-'));
        const destination = path.join(root, 'node');
        fs.mkdirSync(path.join(destination, 'partial'), { recursive: true });
        fs.writeFileSync(path.join(destination, 'partial', 'stale'), 'stale');

        const runner = new mtm.MockTestRunner();
        runner['getPlatform'] = () => 'win32';
        runner['downloadFile'] = async (_url, directory, fileName) => {
            fs.mkdirSync(directory, { recursive: true });
            fs.writeFileSync(path.join(directory, fileName), 'downloaded');
        };

        const descriptor = Object.getOwnPropertyDescriptor(fs, 'rmSync')!;
        let download: Promise<string>;
        try {
            Object.defineProperty(fs, 'rmSync', { ...descriptor, value: undefined });
            download = runner['downloadNode']('v-test', destination);
        } finally {
            Object.defineProperty(fs, 'rmSync', descriptor);
        }

        try {
            await download;
            assert(!fs.existsSync(path.join(destination, 'partial')));
            assert(fs.existsSync(path.join(destination, 'node.exe')));
            assert(fs.existsSync(destination + '.completed'));
        } finally {
            fs.rmSync(root, { recursive: true, force: true });
        }
    });

    it('reports a file blocking a runtime download directory', async function () {
        const root = fs.mkdtempSync(path.join(testutil.getTestTemp(), 'blocked-download-'));
        const destination = path.join(root, 'node');
        fs.writeFileSync(destination, 'not a directory');
        try {
            const runner = new mtm.MockTestRunner();
            await assert.rejects(
                runner['downloadFile']('http://127.0.0.1/unused', destination, 'node.exe'),
                (err: NodeJS.ErrnoException) => err.code === 'EEXIST'
            );
        } finally {
            fs.rmSync(root, { recursive: true, force: true });
        }
    });

    it('MockTest handles node 10 tasks correctly', async function () {
        this.timeout(30000);
        const runner = new mtm.MockTestRunner();
        await runner.LoadAsync(path.join(__dirname, 'fakeTasks', 'node10task', 'entry.js'));
        const nodePath = runner.nodePath;
        assert(nodePath, 'node path should have been correctly set');
        const result = ncp.spawnSync(nodePath, ['-v']);
        const launchError = result.error as NodeJS.ErrnoException | undefined;
        // Endpoint protection on some Windows machines blocks the end-of-life Node 10 binary from launching.
        if (process.platform === 'win32' && launchError && (launchError.code === 'EPERM' || launchError.code === 'EACCES')) {
            console.warn(`Skipping Node 10 version check: Windows denied launching ${nodePath} (${launchError.code}).`);
            this.skip();
        }
        assert.ifError(launchError);
        assert.strictEqual(result.status, 0, 'node -v failed: ' + result.stderr.toString());
        const version = result.stdout.toString().trim();
        assert(semver.satisfies(version, '10.x'), 'Downloaded node version should be Node 10 instead of ' + version);
    })

    it('MockTest handles node 16 tasks correctly', async function () {
        this.timeout(30000);
        const runner = new mtm.MockTestRunner(path.join(__dirname, 'fakeTasks', 'node16task', 'entry.js'));
        await runner.LoadAsync();
        const nodePath = runner.nodePath;
        assert(nodePath, 'node path should have been correctly set');
        const version = ncp.execSync(nodePath + ' -v').toString().trim();
        assert(semver.satisfies(version, '16.x'), 'Downloaded node version should be Node 16 instead of ' + version);
    })

    it('MockTest handles node tasks correctly by async call', async function() {
        this.timeout(30000);
        const runner = await (new mtm.MockTestRunner).LoadAsync(path.join(__dirname, 'fakeTasks', 'node16task', 'entry.js'));
        const nodePath = runner.nodePath;
        assert(nodePath, 'node path should have been correctly set');
        const version = ncp.execSync(nodePath + ' -v').toString().trim();
        assert(semver.satisfies(version, '16.x'), 'Downloaded node version should be Node 16 instead of ' + version);
        await Promise.resolve()
    })

    it('MockTest handles node 20 tasks correctly', async function () {
        this.timeout(30000);
        const runner = await (new mtm.MockTestRunner).LoadAsync(path.join(__dirname, 'fakeTasks', 'node20task', 'entry.js'));
        const nodePath = runner.nodePath;
        assert(nodePath, 'node path should have been correctly set');
        const version = ncp.execSync(nodePath + ' -v').toString().trim();
        assert(semver.satisfies(version, '20.x'), 'Downloaded node version should be Node 20 instead of ' + version);
        await Promise.resolve()
    })

    it('MockTest handles node 24 tasks correctly', async function () {
        this.timeout(30000);
        const runner = await (new mtm.MockTestRunner).LoadAsync(path.join(__dirname, 'fakeTasks', 'node24task', 'entry.js'));
        const nodePath = runner.nodePath;
        assert(nodePath, 'node path should have been correctly set');
        const version = ncp.execSync(nodePath + ' -v').toString().trim();
        assert(semver.satisfies(version, '24.x'), 'Downloaded node version should be Node 24 instead of ' + version);
        await Promise.resolve()
    })

    it('MockTest handles node tasks correctly by async call', async function () {
        this.timeout(30000);
        const runner = await (new mtm.MockTestRunner).LoadAsync(path.join(__dirname, 'fakeTasks', 'node16task', 'entry.js'));
        const nodePath = runner.nodePath;
        assert(nodePath, 'node path should have been correctly set');
        const version = ncp.execSync(nodePath + ' -v').toString().trim();
        assert(semver.satisfies(version, '16.x'), 'Downloaded node version should be Node 16 instead of ' + version);
        await Promise.resolve()
    })

    // it('get mock values of environment variables using getVariable', function (done) {

    //     var a: ma.TaskLibAnswers = <ma.TaskLibAnswers><unknown>{
    //         "getVariable": {
    //             "SECRET_PASSWORD": "123",
    //             "VSTS_TASKVARIABLE_USERNAME": "user_sample"
    //         }
    //     };

    //     mt.setAnswers(a);

    //     const varValFirst = mt.getVariable('SECRET_PASSWORD')
    //     const varValSecond = mt.getVariable('VSTS_TASKVARIABLE_USERNAME')

    //     assert.equal(varValFirst, '123');
    //     assert.equal(varValSecond, 'user_sample');
    //     done();
    // })

    it('gets task variables from a MockTestRuuner execution', function (done) {
        this.timeout(15000);

        var task_path = path.join(__dirname , 'fakeTasks', 'fake_task.js')

        const runner = new mtm.MockTestRunner(task_path)

        process.env['SECRET_PASSWORD'] = '123'
        process.env['VSTS_TASKVARIABLE_USERNAME'] = 'user_sample'

        var a: ma.TaskLibAnswers = <ma.TaskLibAnswers><unknown>{
            "getVariable": {
                "SECRET_PASSWORD2": "12333333",
                "VSTS_TASKVARIABLE_USERNAME2": "user_sample33333333"
            },
            // "getVariables": {
            //     "getVariables": "[{name:'USERNAME',value:'user_sample', secret: false}, {name:'PASSWORD',value:'123', secret: true}]"
            // }
        };

        mt.setAnswers(a);

        console.log(mt.getVariable('SECRET_PASSWORD'))
        console.log(mt.getVariable('VSTS_TASKVARIABLE_USERNAME'))
        console.log(mt.getVariable('SECRET_PASSWORD2'))


        runner.run()

        console.log(runner.stdout)

        console.log(mt.getVariables())
   
        assert.strictEqual(runner.succeeded, true, 'it should succeed getting the variables');
        done();
    })
});
