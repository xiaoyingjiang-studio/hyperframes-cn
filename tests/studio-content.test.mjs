import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collectStudio, draftStudio, studioDigest, assertStudioGuide, hasStudioReadingStructure } from '../scripts/lib/studio-content.mjs';

const reportUrl = 'https://blog.youtube/news-and-events/example/';
const quote = 'Creators uploading Multi-language Audio tracks saw over 25% of watch time come from views in the non-primary language.';
const registry = {
  sources: [
    { id: 'audio', kind: 'html', url: reportUrl, label: 'YouTube' },
    { id: 'blocked-channel', kind: 'atom', channel: 'UCsXVk37bltHxD1rDPwtNM8Q', label: '频道' },
  ],
  topics: [{ slug: 'audio', section: '市场', question: '多语言音轨有怎样的观看空间？', required: ['audio'], keywords: ['audio'], evidenceTerms: ['watch time'] }],
};
const now = new Date('2026-11-28T00:00:00Z');
const fetcher = async url => url === reportUrl
  ? new Response(`<main><p>${quote}</p><p>These observations describe only the subset who uploaded audio during the recorded period.</p></main>`)
  : new Response('', { status: 503 });

test('source failure leaves independent topic available and repeat evidence keeps identical revision', async () => {
  const first = await collectStudio(registry, {}, { fetcher, now });
  assert.equal(first.topics.length, 1);
  assert.equal(first.report.find(row => row.id === 'blocked-channel').status, 'unavailable');
  const second = await collectStudio(registry, first.state, { fetcher, now });
  assert.equal(second.report.find(row => row.id === 'blocked-channel').status, 'waiting');
  assert.equal(second.topics[0].revision, first.topics[0].revision);
});

test('a new first-party regional report becomes a stable article candidate', async () => {
  const regionReport = 'https://blog.youtube/inside-youtube/india-creator-economy/';
  const blog = { id: 'youtube-blog', kind: 'rss', url: 'https://blog.youtube/rss/', label: 'YouTube 博客' };
  const withBlog = { ...registry, sources: [...registry.sources, blog] };
  const mock = async url => {
    if (url === blog.url) return new Response(`<rss><channel><item><title>Impact report for India</title><link>${regionReport}</link><pubDate>Sat, 28 Nov 2026 00:00:00 GMT</pubDate></item></channel></rss>`);
    if (url === regionReport) return new Response('<main><p>Oxford Economics measured GDP contribution and jobs supported by the creative ecosystem in India for the stated reporting period.</p><p>The methodology describes the research scope and defines which economic activities are included.</p></main>');
    return fetcher(url);
  };
  const first = await collectStudio(withBlog, {}, { fetcher: mock, now });
  const regional = first.topics.find(row => row.slug === 'youtube-india-creator-economy');
  assert.ok(regional);
  assert.equal(regional.evidence[0].url, regionReport);
  const second = await collectStudio(withBlog, first.state, { fetcher: mock, now });
  assert.equal(second.topics.find(row => row.slug === regional.slug).revision, regional.revision);
});

test('response order does not change chosen sources and previously published evidence stays available', async () => {
  const blog = { id: 'youtube-blog', kind: 'rss', url: 'https://blog.youtube/rss/', label: 'YouTube 博客' };
  const withBlog = { ...registry, sources: [...registry.sources, blog] };
  const href = id => 'https://blog.youtube/inside-youtube/audio-' + id + '/';
  const published = [{ slug: 'audio', validation: {}, sources: [{ label: 'YouTube 官方博客：Audio earlier report', url: href('earlier') }] }];
  const mock = reverse => async url => {
    if (url === blog.url) {
      const items = ['one', 'two', 'three'].map(id => `<item><title>Audio report ${id}</title><link>${href(id)}</link></item>`);
      return new Response('<rss><channel>' + items.join('') + '</channel></rss>');
    }
    if (!url.includes('/audio-')) return fetcher(url);
    if (url.includes(reverse ? '-one/' : '-two/')) await new Promise(resolve => setTimeout(resolve, 15));
    return new Response(`<main><p>${quote}</p><p>These observations describe only the subset who uploaded audio during the recorded period.</p></main>`);
  };
  const first = await collectStudio(withBlog, {}, { fetcher: mock(false), now, published });
  const second = await collectStudio(withBlog, first.state, { fetcher: mock(true), now, published });
  assert.equal(first.topics[0].revision, second.topics[0].revision);
  assert.ok(second.topics[0].evidence.some(source => source.url === href('earlier')));
});

const answer = '平台披露的数字描述上传多语言音轨者的观看组成，可以用来理解跨语种观众的观看机会，具体到自己的作品仍需小范围验证。';
const body = '## 数据范围\n\n' + answer.repeat(4) + '\n\n## 如何先试\n\n' + answer.repeat(4) + '\n\n1. 选一条作品。\n2. 准备另一种语言的开头。\n3. 记录理解反馈。';

test('a reader can scan a genuine comparison or sequence, while prose and code examples do not pass', () => {
  const table = '| 方案 | 适用情况 |\n| --- | --- |\n| 字幕 | 画面能讲清楚 |\n| 配音 | 关键解释依赖旁白 |';
  assert.ok(hasStudioReadingStructure(table));
  assert.ok(hasStudioReadingStructure(body));
  assert.ok(!hasStudioReadingStructure(answer));
  assert.ok(!hasStudioReadingStructure('\x60\x60\x60markdown\n' + table + '\n\x60\x60\x60'));
});

test('USD claims in headline, summary or body must match the source magnitude before model review', async () => {
  const source = 'In 2025 the ecosystem contributed over $60 billion to the U.S. GDP.';
  const topic = {
    slug: 'youtube-us-creator-economy',
    section: '市场',
    question: '创作者经济报告显示怎样的市场机会？',
    required: ['report'],
    evidence: [{ id: 'report', label: 'YouTube', url: reportUrl, files: [{ path: 'article', text: source }] }],
  };
  const useAmount = value => `报告中的 ${value} 美元说明了什么`;
  const valid = { title: useAmount('600 亿'), answer, body };
  const cases = [
    { ...valid, title: useAmount('60 亿') },
    { ...valid, answer: answer + '报告显示 GDP 贡献超过 60 亿美元。' },
    { ...valid, body: body + '\n\n报告显示 GDP 贡献超过 60 亿美元。' },
    { ...valid, body: body + '\n\n报告显示 GDP 贡献超过 **60 亿**美元。' },
    { ...valid, body: body + '\n\n| 指标 | 数值 |\n| --- | --- |\n| GDP 贡献 | **60**亿美元 |\n| 范围 | 美国 |' },
  ];
  for (const candidate of cases) {
    let reviews = 0;
    await assert.rejects(draftStudio(topic, {
      call: async instructions => {
        if (instructions.startsWith('独立核验')) reviews++;
        return candidate;
      },
    }), /美元金额与原文数量级不符/);
    assert.equal(reviews, 0);
  }
  const reference = { sourceId: 'report', paragraph: 0 };
  const review = { supported: true, issues: [], evidence: { answer: [reference], first: [reference], second: [reference] } };
  const published = { ...valid, body: body + '\n\n报告显示 GDP 贡献超过 **600 亿**美元。' };
  const draft = await draftStudio(topic, { call: async instructions => instructions.startsWith('独立核验') ? review : published });
  assert.equal(draft.title, valid.title);
});

test('independent rejection blocks fabricated gains and digest binds article, summary, and sources', async () => {
  const [topic] = (await collectStudio(registry, {}, { fetcher, now })).topics;
  const create = { title: '多语言音轨与海外观看机会', answer, body };
  let called = 0;
  await assert.rejects(draftStudio(topic, {
    call: async () => ++called % 2 ? { ...create, answer: answer + '所有频道流量增长四倍。' } : { supported: false, issues: ['观看占比不能写成流量增长'] },
  }), /独立核验未通过/);
  assert.equal(called, 4);
  called = 0;
  const reference = { sourceId: 'audio', paragraph: 0 };
  const draft = await draftStudio(topic, {
    call: async () => ++called % 2 ? create : { supported: true, issues: [], evidence: { answer: [reference], first: [reference], second: [reference] } },
  });
  const guide = { slug: topic.slug, section: topic.section, sources: draft.sources, validation: { mode: 'independent-model-and-evidence', revision: topic.revision } };
  const intent = { title: draft.title, question: topic.question, answer };
  guide.validation.digest = studioDigest(guide, draft.body, intent);
  assert.doesNotThrow(() => assertStudioGuide(guide, draft.body, intent));
  assert.throws(() => assertStudioGuide(guide, draft.body, { ...intent, answer: answer + '保证增长。' }), /独立|有效核验/);
  const edited = { ...guide, validation: { ...guide.validation, mode: 'source-editor-reviewed' } };
  assert.throws(() => assertStudioGuide(edited, draft.body, intent), /有效核验/);
  assert.doesNotThrow(() => assertStudioGuide({ ...edited, reviewedAt: '2026-11-28' }, draft.body, intent));
});
