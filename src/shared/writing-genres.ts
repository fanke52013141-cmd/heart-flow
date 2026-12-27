export const writingGenres = ['opinion', 'explainer', 'tutorial', 'analysis'] as const
export type WritingGenre = typeof writingGenres[number]

export interface GenreGuide {
  label: string
  goal: string
  write: string
  review: string
  preserve: string
}

/** 把正文组织、复审检查和后续保留条件分开。随版本保存当时的文本。 */
export const genreGuides: Record<WritingGenre, GenreGuide> = {
  opinion: {
    label: '观点文',
    goal: '帮读者在具体条件下做取舍',
    write: '从读者面临的两个真实选择切入，说清各自代价。围绕作者提供的判断展开一条论证，给出支持理由，认真回应最有力的反例。结尾说明哪项条件改变会让建议反转。缺少明确立场时只给条件式建议，不能替作者认领体验或偏好。挑一个真实分歧，让两种做法在同一场景中面对同一成本。分清眼下的收益和长期代价。写完自查，去掉题目中的行业名后仍然通用的空话应删掉，不能把作者没有认可的选项写成他的主张。',
    review: '找出文中支持判断的关键理由。核查有没有偷换前提、回避反例，或把有条件的建议扩大成普遍结论。缺少证据时指出缺口，不代拟作者立场。指出最强反例能否改变结论，并给出最小修改。',
    preserve: '保留作者选择、代价、反例和建议成立的前提，不把倾向改成断言。'
  },
  explainer: {
    label: '知识讲解',
    goal: '帮读者用自己的话解释一个机制',
    write: '从一个读者能预测结果的现象进入，先点出容易混淆的概念，再沿同一例子解释中间机制。新术语首次出现时交代含义。用一个只改一项条件的对照说明边界，让读者能判断新情形。类比要点明失效处，不以比喻代替机制。每解释一个关键环节，都让读者能说清哪个条件通过什么过程改变结果。用新情形做一道小预测，紧接着解释答案，避免只复述定义。若输入例子不成立，先说明缺少的条件。',
    review: '按读者已有知识核对术语、例子与推理顺序。找出第一处跳步或会让人误解的类比，检查读者能否把解释用于另一个情形。换一组条件复算或复述，指出结论开始失效的位置。',
    preserve: '保留定义、关键中间步骤、反例和类比的适用范围，不能简化出错误因果。'
  },
  tutorial: {
    label: '操作教程',
    goal: '让读者完成一件事并能检查结果',
    write: '先写完成后的可见结果和必要前提。用同一份输入贯穿操作，每一步都让读者知道做什么、在哪里确认结果。把最容易卡住的故障和恢复动作放在对应步骤旁。给出最终验收办法。缺少界面、版本或参数依据时说明需要核对什么，不虚构按钮或成功记录。读者要求样稿、清单或表格时直接交付完整可用的示例，逐项核对数量。材料有勘误时先处理版本关系，所有成品统一采用定稿值，示例旧值只用于说明更正过程。最后从成品反查输入，指出漏改后怎样恢复。',
    review: '按新手的执行顺序试走一遍，定位第一个无法继续的步骤。检查输入、依赖、成功信号、失败恢复和最终验收是否具体，并核实界面名称有无依据。按照任务逐项点验交付数量，查找遗漏的旧值。',
    preserve: '保留前置条件、操作顺序、参数、验收信号和出错后的恢复路径。'
  },
  analysis: {
    label: '深度分析',
    goal: '分清证据能支持什么，哪些解释仍需验证',
    write: '从可验证的问题开始，先确定比较对象、时间、单位、分母和来源。将直接观察、推算过程与可能解释分开写。提出一个可信的替代解释，说明什么证据能区分它们。材料口径不一时并列呈现并说明缺口，不硬排高低。没有实测记录时明确按资料分析。关键推导保留原始数、算式和单位，变化量注明相对变化或百分点。总量与比率方向相反时解释分母作用。只在材料充分时给出投资或因果结论，否则列清还需控制的变量与下一次的观测办法。',
    review: '逐项检查关键数字的来源、分母、单位和推算过程。指出口径不一致、样本限制与因果跳跃，核查结论能否排除别的解释，不能把无依据的推算当成实测。独立复算各项变化，区分同一口径的正确推导与材料未直接给出的新事实。',
    preserve: '保留来源、单位、时间范围、分母、样本限制及不确定性，区分观察、推算和解释。'
  }
}

export const genreOptions = writingGenres.map(value => ({ value, label: genreGuides[value].label }))

const signals: Record<WritingGenre, RegExp> = {
  opinion: /观点文|该不该|要不要|是否值得|值不值得|应不应该|如何取舍|怎么选|是否应该|反方观点|我的主张/,
  explainer: /知识讲解|科普文|是什么|什么是|怎么理解|如何理解|原理|运作机制|工作机制|通俗解释|概念辨析|为什么会/,
  tutorial: /操作教程|实操文章|一步步|手把手|操作步骤|操作指南|如何(?:搭建|配置|安装|制作|操作|完成|导入|导出)|怎么(?:搭建|配置|安装|制作|操作|完成|导入|导出)|故障排查|验收步骤/,
  analysis: /对比分析|深入分析|深度分析|数据分析|横向测评|横评|实测对比|比较口径|差异原因|证据是否|数据能否|归因分析/
}

/** 只推荐，不替用户作选择。不从规则名称、样文或正文推断长期偏好。 */
export function recommendGenres(question: string, outline: string) {
  for (const [source, text] of [['核心问题', question], ['提纲', outline]] as const) {
    const positive = text.replace(/(?:别写|不要写|不用写|不做|避免写|无需写|不写)[^，。！？、\n]{0,14}/g, '')
    const matches = writingGenres.flatMap(genre => {
      const hit = signals[genre].exec(positive)
      return hit ? [{ genre, reason: source + '中有“' + hit[0] + '”' }] : []
    })
    if (matches.length) return matches
  }
  return []
}

export function isWritingGenre(value: string): value is WritingGenre {
  return writingGenres.some(item => item === value)
}
