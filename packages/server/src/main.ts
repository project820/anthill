import { fileURLToPath, pathToFileURL } from 'node:url';
import { createApp } from './app.ts';
import { withToolFolders } from './homes.ts';
import { serviceUpdates } from './updates.ts';

export { createApp };

/** What to do about it, for somebody who only wanted to open the app. */
function trouble(error: unknown): string | undefined {
  const { code, message } = error as NodeJS.ErrnoException, address = 'http://127.0.0.1:' + (process.env.AFLOW_PORT ?? 4848);
  if (code === 'EADDRINUSE') return address + ' 주소를 다른 프로그램이 쓰고 있습니다. Anthill이 이미 켜져 있는지 브라우저에서 열어 보세요. 다른 주소로 켜려면 AFLOW_PORT를 지정하세요.';
  if (message.startsWith('데이터 디렉터리를')) return message + '\nAnthill이 이미 켜져 있습니다. 브라우저에서 ' + address + ' 을 열어 보세요.';
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  let app: ReturnType<typeof createApp> | undefined;
  process.env.PATH = withToolFolders(process.env.PATH);
  try {
    // Submarine comes with Anthill. It hears and sends nothing before a person opens it and agrees. AFLOW_SUBMARINE=0 leaves it out.
    const submarine = process.env.AFLOW_SUBMARINE !== '0';
    const updates = serviceUpdates(fileURLToPath(new URL('../../../', import.meta.url)));
    app = createApp({ submarine, submarineTalk: submarine, updates });
    console.log(await app.listen());
    updates?.opened();
    // launchd opens Anthill again once this process is gone. A server that does not close in time comes back as it was.
    if (updates) updates.onRestart = () => {
      const late = setTimeout(() => process.exit(1), 15_000);
      app!.close().then(() => { clearTimeout(late); updates.putInPlace(process.env.AFLOW_DATA!); })
        .catch((error: Error) => { console.error('새 버전으로 바꾸지 못했습니다: ' + error.message); }).finally(() => process.exit(0));
    };
    app.warm();
    for (const signal of ['SIGINT', 'SIGTERM'] as const) {
      process.once(signal, () => { void app!.close(); });
    }
  } catch (error) {
    await app?.close();
    const said = trouble(error);
    if (!said) throw error;
    console.error(said);
    process.exitCode = 1;
  }
}
