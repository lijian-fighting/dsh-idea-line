window.__ModuleLoader__.load({ id: '@local/dsh-idea-line', factory() {
  return {
    inject: ['contextMenus', 'locale'],
    apply(ctx) {
      const ns = 'idea-line';
      ctx.effect(() => ctx.locale.register(ns, {
        zh: { open: '在 IntelliJ IDEA 中打开', sent: '已向 IntelliJ IDEA 发送跳转请求', failed: '无法在 IntelliJ IDEA 中打开' },
        en: { open: 'Open in IntelliJ IDEA', sent: 'Sent jump request to IntelliJ IDEA', failed: 'Could not open in IntelliJ IDEA' },
      }));
      const t = ctx.locale.bind(ns);
      ctx.effect(() => ctx.contextMenus.register({
        id: 'idea-line.file', target: 'file', order: 105,
        resolve({ sessionId, path, line }) {
          if (!Number.isSafeInteger(line) || line < 1) return [];
          return [{ id: 'open', label: `${t('open')} · L${line}`, run: async () => {
            try {
              const response = await fetch('/local-idea-line/open', {
                method: 'POST', credentials: 'same-origin', redirect: 'error',
                headers: { 'Content-Type': 'application/json', 'X-DSH-Idea-Line': '1' },
                body: JSON.stringify({ sessionId, path, line }), signal: AbortSignal.timeout(10000),
              });
              const result = await response.json();
              if (!response.ok || result.ok !== true) {
                ctx.contextMenus.notify(result.error || t('failed'));
                return;
              }
              ctx.contextMenus.notify(t('sent'), true);
            } catch { ctx.contextMenus.notify(t('failed')); }
          } }];
        },
      }));
    },
  };
} });
