import { test, expect, type APIRequestContext } from '@playwright/test';
import buildForm from './form';

const processEnv = { ...process.env };
const targetJob = process.env.JOB ?? 'micro-video-portal-frontend';
const targetEnv = process.env.ENV ?? '172.25.20.166';
const targetBranch = process.env.GIT_BRANCH1 ?? 'origin/dev';
const pollTimeoutMs = (process.env.POLL_TIMEOUT_MIN || 10) as number * 60 * 1000;

/*
  发送企业微信通知
*/
async function sendNotification(request: APIRequestContext, content: string) {
  const notifyResponse = await request.post(
    'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=f47d8d4e-cca9-40e1-86f5-e533ab2ccd3f',
    {
      headers: {
        'Content-Type': 'application/json',
      },
      data: {
        msgtype: 'markdown',
        markdown: {
          content,
        },
      },
    }
  );
  expect(notifyResponse.ok()).toBeTruthy();
  const notifyResult = await notifyResponse.json();
  expect(notifyResult.errcode).toBe(0);
}

/*
运行：
ENV=172.25.20.166 GIT_BRANCH1=origin/dev JOB=micro-video-portal-frontend LDAP_USER=admin LDAP_PWD=123456 \
  pnpm exec playwright test tests/jenkins/jenkins.spec.ts -g "video" --project=chromium --headed
*/

test.describe('jenkins module', () => {
  // 视频服务平台-前端应用
  test(`jenkins::video`, async ({ page, request }) => {
    test.setTimeout(pollTimeoutMs + 60 * 1000);

    const jenkinsUrl = encodeURI(
      `http://172.25.23.202:665/jenkins/job/00应用子系统_多维/view/视频服务平台-前端应用-dev/job/${targetJob}/build`
    );
    const signInUrl = 'http://172.25.21.141/users/sign_in';
    await page.goto(jenkinsUrl, { waitUntil: 'domcontentloaded' });

    // 进入登录页
    await Promise.all([
      page.waitForURL(signInUrl, { waitUntil: 'domcontentloaded' }),
      page.click('.login a'),
    ]);
    // 登录
    await page.getByRole('textbox', { name: 'LDAP Username' }).click();
    await page.getByRole('textbox', { name: 'LDAP Username' }).fill(processEnv.LDAP_USER ?? '');
    await page.getByRole('textbox', { name: 'LDAP Username' }).press('Tab');
    await page.getByRole('textbox', { name: 'Password' }).fill(processEnv.LDAP_PWD ?? '');
    await page.getByRole('button', { name: 'Sign in' }).click();

    await page.waitForURL(jenkinsUrl, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(5000);

    const formLocator = page.locator('form[name=parameters]');
    // 解析参数表单
    await formLocator.evaluate(buildForm);

    // 触发构建
    console.log('===触发构建', targetEnv, targetBranch, targetJob);
    console.log('===构建地址', jenkinsUrl);
    await formLocator.evaluate(
      async (form: any, { targetJob, processEnv }) => {
        const payload = { ...form._payload };
        const { parameter = [], ...rest } = payload;

        const bodyParams = parameter.map((item: { name: string; value: string }) => {
          item.value = processEnv[item.name] || item.value;
          return [
            ['name', item.name],
            ['value', item.value],
          ];
        });
        const body = new URLSearchParams([
          ...(bodyParams as string[][]),
          ...Object.entries(rest as Record<string, string>),
          ['json', JSON.stringify(payload)],
          ['Submit', 'Build'],
        ]).toString();

        await fetch(
          encodeURI(
            `http://172.25.23.202:665/jenkins/job/00应用子系统_多维/view/视频服务平台-前端应用-dev/job/${targetJob}/build?delay=0sec`
          ),
          {
            headers: {
              'cache-control': 'max-age=0',
              'content-type': 'application/x-www-form-urlencoded',
            },
            body,
            method: 'POST',
            mode: 'cors',
            credentials: 'include',
          }
        );
      },
      { targetJob, processEnv }
    );
    await page.waitForTimeout(30000);
    // 等待构建完成
    const buildCompleted = await page.evaluate(
      async ({ pollTimeoutMs }) => {
        const startTime = Date.now();

        while (Date.now() - startTime < pollTimeoutMs) {
          const buildStatusIcon = document.querySelector(
            '.build-row .build-icon img'
          ) as HTMLImageElement;
          if (buildStatusIcon) {
            if (buildStatusIcon.title.includes('Success')) {
              return true;
            } else if (buildStatusIcon.title.includes('Failed')) {
              return false;
            }
          }
          // 每 5 秒检查一次页面状态
          await new Promise((resolve) => setTimeout(resolve, 5000));
        }
        // Jenkins 构建超时
        return false;
      },
      { pollTimeoutMs }
    );
    // 发起通知
    if (buildCompleted) {
      await sendNotification(
        request,
        `<font color="info">Jenkins 构建成功 ([点击查看](${jenkinsUrl}))</font>\n
任务：${targetJob}
环境：${targetEnv || '--'}
分支：${targetBranch || '--'}`
      );
    } else {
      await sendNotification(
        request,
        `<font color="warning">Jenkins 构建失败 ([点击查看](${jenkinsUrl}))</font>\n
任务：${targetJob}
环境：${targetEnv || '--'}
分支：${targetBranch || '--'}`
      );
    }

    expect(buildCompleted).toBeTruthy();
    await page.pause();
  });
});
