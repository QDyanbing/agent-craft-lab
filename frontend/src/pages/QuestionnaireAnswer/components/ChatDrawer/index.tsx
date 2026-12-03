import { RobotOutlined } from '@ant-design/icons';
import { Bubble, Sender, type BubbleItemType } from '@ant-design/x';
import { Alert, Drawer, FloatButton } from 'antd';
import { useRef, useState, type ComponentRef } from 'react';
import { useTranslation } from 'react-i18next';
import pageStyles from '../../index.module.less';
import useChat from '../../models/useChat';
import styles from './index.module.less';

export default () => {
  const { loading, error, history, pending, reply, draft, setDraft, onChat, onCancel } = useChat();

  const { t } = useTranslation('questionnaireAnswer');

  const [open, setOpen] = useState(false);
  const senderRef = useRef<ComponentRef<typeof Sender>>(null);

  const messages = pending ? [...history, pending] : history;
  const items: BubbleItemType[] = messages.map((message, index) => ({ ...message, key: index }));
  if (!items.length) {
    items.push({ key: 'welcome', role: 'assistant', content: t('chat.welcome') });
  }
  if (pending) {
    items.push({
      key: items.length,
      role: 'assistant',
      content: reply,
      loading: !reply,
      streaming: true,
    });
  }

  return (
    <>
      <FloatButton
        type="primary"
        shape="square"
        aria-label={t('chat.title')}
        aria-haspopup="dialog"
        aria-expanded={open}
        content={t('chat.trigger')}
        icon={<RobotOutlined aria-hidden />}
        className={pageStyles.chatTrigger}
        onClick={() => setOpen(true)}
      />
      <Drawer
        title={t('chat.title')}
        size="min(100vw, 520px)"
        open={open}
        closable={{ 'aria-label': t('chat.close') }}
        classNames={{ body: styles.body }}
        onClose={() => setOpen(false)}
        afterOpenChange={(visible) => visible && senderRef.current?.focus()}
      >
        <Bubble.List
          autoScroll
          aria-live="polite"
          aria-label={t('chat.history')}
          items={items}
          className={styles.messages}
          classNames={{ content: styles.content }}
          role={{
            assistant: {
              header: t('chat.assistant'),
              avatar: <RobotOutlined aria-hidden />,
              placement: 'start',
            },
            user: { header: t('chat.you'), placement: 'end' },
          }}
        />
        {error && <Alert showIcon type="error" title={error} />}
        <Sender
          ref={senderRef}
          autoSize={{ minRows: 2, maxRows: 5 }}
          value={draft}
          loading={loading}
          readOnly={loading}
          placeholder={t('chat.placeholder')}
          suffix={(_, { components: { LoadingButton, SendButton } }) =>
            loading ? (
              <LoadingButton aria-label={t('chat.stop')} />
            ) : (
              <SendButton aria-label={t('chat.send')} />
            )
          }
          onChange={setDraft}
          onSubmit={onChat}
          onCancel={onCancel}
        />
      </Drawer>
    </>
  );
};
