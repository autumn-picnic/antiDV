import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { brandAssets } from '@/config/brand-assets'
import HomeHeader from '../components/home-header'
import '../styles/figma-home.css'
import '../styles/privacy-page.css'

export const metadata: Metadata = {
  title: '隐私说明',
  description: '小安会保存什么、会把什么交给谁处理，以及你可以自己控制和删除哪些内容。',
  alternates: { canonical: '/privacy' },
  robots: { index: false },
}

const updatedAt = '2026 年 12 月 18 日'
const supportEmail = 'support@xiaoan.app'

const Mail = () => <a href={`mailto:${supportEmail}`}>{supportEmail}</a>
const Path = ({ children }: { children: ReactNode }) => <span className="privacy-path">「{children}」</span>

const sections = [
  { id: 'storage', title: '对话如何保存' },
  { id: 'masking', title: '发给 AI 之前，我们先隐藏身份线索' },
  { id: 'memory', title: '小安会记住什么' },
  { id: 'providers', title: '哪些服务商会接触你的信息' },
  { id: 'other-data', title: '除了对话，我们还会保存这些' },
  { id: 'controls', title: '你可以随时做的事' },
  { id: 'analysis', title: '团队分析：可选，不勾选也能用' },
  { id: 'limits', title: '这份说明的边界' },
] as const

const providers: [string, string, string][] = [
  ['微软 Azure', '身份线索识别、回答生成、内容安全检查、语音转写、数据存储', '识别服务收到你的原话；回答生成等环节收到已隐藏身份线索的文字；语音转写收到你的录音'],
  ['Typesafe', '判断你的话是否涉及危险、该用哪类内容回答', '已隐藏身份线索的当前消息和最近几轮对话'],
  ['Clerk', '注册和登录', '你的登录信息和昵称'],
  ['OpenAI', '为已保存的对话生成标题', '该对话第一条消息（已隐藏身份线索的版本）'],
  ['GeoJS', '根据 IP 地址推测你所在的国家、地区和城市，用于排查问题和管理反馈', '你的 IP 地址，不含对话内容'],
  ['Google Fonts', '为页面提供字体', '你的浏览器在打开页面时会向 Google 请求字体文件，Google 因此能看到你的 IP 地址和浏览器类型，不含对话内容'],
]

function Section({ index, children }: { index: number, children: ReactNode }) {
  const { id, title } = sections[index]
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="privacy-section">
      <h2 id={`${id}-title`}><span aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>{title}</h2>
      {children}
    </section>
  )
}

export default function PrivacyPage() {
  return (
    <div className="figma-home privacy-page min-h-screen">
      <HomeHeader privacy />
      <main>
        <header className="privacy-hero">
          <Image src={brandAssets.values.privacy} alt="" width={450} height={412} priority className="privacy-hero-art" />
          <div>
            <h1>隐私说明<span>你的安全是第一位的</span></h1>
            <p>这份说明告诉你：小安会保存什么、会把什么交给谁处理，以及你可以自己控制和删除哪些内容。我们尽量如实写出做法，包括做不到的部分。关于隐私的任何问题，都可以发邮件到 <Mail /> 进行咨询。</p>
            <p className="privacy-updated">更新日期：<time dateTime="2026-12-18">{updatedAt}</time></p>
          </div>
        </header>

        <div className="privacy-body">
          <nav aria-label="隐私说明目录" className="privacy-toc">
            <h2>目录</h2>
            <ol>
              {sections.map(({ id, title }, i) => <li key={id}><a href={`#${id}`}><span aria-hidden="true">{String(i + 1).padStart(2, '0')}</span>{title}</a></li>)}
            </ol>
          </nav>

          <div className="privacy-sections">
            <Section index={0}>
              <h3>游客</h3>
              <p>不登录也可以聊天。游客的对话保存在云端，通过本浏览器里的游客凭证找回。游客凭证的有效期是 7 天；清除浏览器 Cookie 或凭证过期之后，你无法再找回这些对话，过期的游客对话会被定时清除。数据库里只保存凭证的哈希，不保存凭证本身。</p>
              <h3>登录用户</h3>
              <p>登录后默认逐轮保存对话，每一轮保留 30 天，到期自动清除。你可以在<Path>我的中心-隐私与保存-聊天记录</Path>里选择：</p>
              <ul>
                <li><strong>逐轮保存：</strong>每一轮各自保留 1 至 90 天。</li>
                <li><strong>整段会话保留：</strong>整段对话按你设定的天数保留。</li>
                <li><strong>不保存新的聊天历史：</strong>小安只在当前对话里临时使用上下文，闲置 24 小时后清除，服务重启时也可能丢失。不保存不影响正常聊天。</li>
              </ul>
              <h3>我们保存的是两份内容</h3>
              <p>你输入的原话，以及隐藏身份线索之后的版本。保存原话是为了让你刷新页面后还能看到自己写过的话。你的原话和用来还原「已隐藏」信息的对照内容，在写入数据库之前会先经过应用层加密，加密密钥由微软云的密钥保管服务管理。</p>
            </Section>

            <Section index={1}>
              <p>我们建议与小安对话时，避免提及真实的个人信息。如果有提及个人信息，小安也设置了应对方式：每条消息在交给小安的 AI 模型之前，会先经过识别：姓名、手机号、邮箱、身份证号、地址、单位等会被替换成「已隐藏」的占位符，AI 模型只看到占位符。</p>
              <figure className="privacy-example">
                <figcaption>脱敏示例</figcaption>
                <div className="privacy-example-row"><span>你的原话</span><span>他每天晚上给我打电话，我的号码是 138……</span></div>
                <div className="privacy-example-row"><span>AI 看到的</span><span>他每天晚上给我打电话，我的号码是 <mark>[电话已隐藏]</mark></span></div>
              </figure>
              <h3>请注意这些限制</h3>
              <ul>
                <li>识别服务（微软 Azure）要先收到你的原话，才能完成识别。</li>
                <li>识别不保证百分之百。把握不够高的姓名或地址可能不会被隐藏。我们没有给姓名和地址另设兜底规则。</li>
                <li>年龄、性别、「男朋友」「同事」这类称呼会保留。具体的学校、单位会被概括成「所在学校」「所在单位」，但这样的概括仍会让小安知道你和哪一类场所有关。</li>
                <li>为了让对话读起来自然，小安的回复里可能显示你自己提供过的姓名、电话等信息，显示的是你本人在对话里写过的内容。</li>
              </ul>
              <p className="privacy-callout">所以，<strong>请尽量不要写真实姓名、证件号、电话和详细住址</strong>。小安不需要这些信息也能帮到你。</p>
            </Section>

            <Section index={2}>
              <h3>这一次对话里的记忆</h3>
              <p>为了不让你重复说明，小安会从对话中整理「笔记」，例如你的处境、你不愿意做的事、你已经尝试过的做法。每条笔记都必须有你说过的话作为依据，整理时使用的是已隐藏身份线索的文字。目前不能单独删掉某一条笔记，也不能关闭这项对话内的记忆；如果不希望被记录，可以选择「不保存新的聊天历史」，或者删除这段对话，笔记会随对话一起删除。</p>
              <h3>登录后的跨对话记忆</h3>
              <p>登录用户默认开启跨对话记忆，让新对话能接上之前的情况。它主要依据你说过的内容整理，保留期限与你的对话保存期限一致，每次使用会顺延。你可以在<Path>我的中心-隐私与保存-记忆</Path>里随时关闭这项记忆，关闭后已记下的内容会立即清除；也可以只清除、查看或导出它记下的内容。</p>
              <h3>你自己决定是否提供的信息</h3>
              <p>称呼、省市地区、回答偏好需要你登录后明确授权，默认不授权，有效期 1 至 90 天，到期自动清除，你可以随时撤回。</p>
            </Section>

            <Section index={3}>
              <p>小安的运行依赖下面这些服务，它们只用于让小安工作，不用于广告画像：</p>
              <div className="privacy-table-wrap">
                <table className="privacy-table">
                  <thead><tr><th scope="col">服务商</th><th scope="col">做什么</th><th scope="col">收到什么</th></tr></thead>
                  <tbody>
                    {providers.map(([name, purpose, data]) => <tr key={name}>
                      <th scope="row">{name}</th>
                      <td data-label="做什么">{purpose}</td>
                      <td data-label="收到什么">{data}</td>
                    </tr>)}
                  </tbody>
                </table>
              </div>
              <p className="privacy-note">但需要告知的是，虽然小安使用的服务商有明确“不留存、不用于训练”的政策，但我们还没有从所有服务商处取得单独书面确认。</p>
            </Section>

            <Section index={4}>
              <ul className="privacy-terms">
                <li><strong>访问信息</strong>每一轮对话会记录时间、你的 IP 地址，以及根据 IP 推测的国家、地区和城市（只是推测，可能不准）。这些用于排查问题和管理反馈，与这一轮对话同期保存、同期清除。</li>
                <li><strong>出错记录</strong>如果某次回复失败，我们会保存你发送的那条消息，用于查找原因。你可以在<Path>我的中心-隐私与保存-数据与账号</Path>里删除。</li>
                <li><strong>语音输入</strong>如果你使用语音，提交的录音和识别出的文字会被保存。清空对话或点「快速离开」不会删除它们，请在<Path>我的中心-隐私与保存-数据与账号</Path>里单独删除。</li>
                <li><strong>留言和评价</strong>你填写的评分、建议，以及留言表单里的姓名、手机、微信、邮箱（都是选填）。留言可以在<Path>我的中心-隐私与保存-数据与账号</Path>里删除。</li>
                <li><strong>调试记录</strong>为了保证回复质量和排查问题，每一轮对话会附带保存一份处理过程记录，里面是已隐藏身份线索的文字和系统的判断结果，和这一轮对话同期清除。只有被授权的团队成员可以读取。</li>
                <li><strong>Cookie</strong>我们使用游客凭证、当前会话标识等必要 Cookie，以及登录服务的 Cookie。没有用于广告的 Cookie。</li>
              </ul>
            </Section>

            <Section index={5}>
              <ul className="privacy-terms">
                <li><strong>删除对话</strong>在对话列表里删除单个对话，或「清空全部对话」。删除后对话从数据库中移除，页面上立即无法访问。备份和数据库恢复副本里的内容最长会在 7 天内过期。删除对话不会自动清除登录后的跨对话记忆。</li>
                <li><strong>关闭保存</strong>在<Path>我的中心-隐私与保存-聊天记录</Path>里选择「不保存新的聊天历史」，也可以同时删除已有历史。</li>
                <li><strong>撤回授权</strong>称呼、地区、回答偏好随时可在<Path>我的中心-隐私与保存-个人信息</Path>里撤回，撤回后立即清除。团队分析授权也可以在<Path>我的中心-隐私与保存-数据与账号</Path>里撤回。</li>
                <li><strong>管理跨对话记忆</strong>在<Path>我的中心-隐私与保存-记忆</Path>里关闭、清除、查看或导出登录后的跨对话记忆。</li>
                <li><strong>删除语音录音、留言和出错记录</strong>在<Path>我的中心-隐私与保存-数据与账号</Path>里选择删除，删除后无法恢复。</li>
                <li><strong>删除账号</strong>在账号设置里删除账号。账号删除会清除你的对话和记忆，并取消你在登录服务里的账号；少量不含对话内容的账号标记和操作记录会按安全和审计需要保留一段时间。</li>
                <li><strong>快速离开</strong>点击「快速离开」会清除本浏览器里的凭证并跳转到其他页面，但<em>不会删除服务器上已保存的对话</em>，游客会因此失去找回这些对话的凭证。</li>
                <li><strong>如果设备可能被他人查看</strong>建议使用无痕窗口，聊完及时删除对话，并避免写下真实姓名和住址。</li>
              </ul>
              <p className="privacy-note">如果你在页面上找不到或无法完成上面的操作，例如凭证已经过期、无法再打开那段对话，都可以发邮件到 <Mail />，说明你想处理的事项，我们会协助核实和处理。为了保护你，请不要在邮件里写下对话内容、真实姓名或住址。</p>
            </Section>

            <Section index={6}>
              <p>注册或登录时，你可以选择是否同意把游客对话以及登录后的对话经过去标识化处理后保存，供团队分析，用来改进小安的回复与服务。这个选项默认不勾选，是否勾选都不影响使用。</p>
              <p>要说明的是：去标识化依靠上面第 2 节的识别，有漏掉的可能；授权覆盖你选择之后新建的对话。撤回授权后，团队在分析后台里不能再看到相关对话；但你已经提交的评分和建议，以及已经被导出的分析结果，不会因撤回而消失。</p>
            </Section>

            <Section index={7}>
              <p>小安尽可能将隐私和安全放在第一位，但我们不能保证消息永不泄露，也不能保证任何识别百分之百准确。如果你的设备或账号被他人控制，对话内容可能被对方看到，请先确保设备安全。</p>
              <p className="privacy-emergency">如果你正处于危险之中，请直接拨打 <a href="tel:110">110</a>；需要医疗救助请拨打 <a href="tel:120">120</a>。</p>
              <p>这份说明会随小安的功能变化而更新，更新时会修改文首的更新日期。有疑问可以发邮件到 <Mail />。</p>
            </Section>

            <Link href="/" className="privacy-home-link">返回首页</Link>
          </div>
        </div>
      </main>
    </div>
  )
}
