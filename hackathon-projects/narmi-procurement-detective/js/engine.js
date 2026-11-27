/* G1-R local analysis engine.
   "달이 AI 분석" is an offline rule/score helper inspired by PPS AI agents —
   it is not a live government system.
*/
(function (global) {
  "use strict";

  var WEIGHTS = {
    awardRate: 35,
    bidderCount: 10,
    pricePattern: 20,
    restrictiveCondition: 5,
    rebidHikes: 20,
    negotiatedShift: 10,
    threshold: 80,
  };

  function weightsFrom(bank) {
    if (bank && bank.briasWeights) {
      return Object.assign({}, WEIGHTS, bank.briasWeights);
    }
    return WEIGHTS;
  }

  function scoreAwardRate(pct) {
    if (pct >= 99.0) return 35;
    if (pct >= 98.0) return 30;
    if (pct >= 97.0) return 24;
    if (pct >= 95.0) return 16;
    if (pct >= 92.0) return 8;
    return 2;
  }

  function scoreBidderCount(n) {
    if (n <= 2) return 10;
    if (n === 3) return 7;
    if (n === 4) return 4;
    if (n <= 6) return 2;
    return 0;
  }

  function scorePricePattern(intervals) {
    if (!intervals) return 0;
    if (intervals.uniform) return 20;
    if (intervals.nearUniform) return 10;
    return 0;
  }

  function scoreRestrictive(r) {
    return r && r.present ? 5 : 0;
  }

  function scoreRebid(r) {
    if (!r) return 0;
    if (r.count >= 2) return 20;
    if (r.count === 1) return 10;
    return 0;
  }

  function scoreNegotiated(flag) {
    return flag ? 10 : 0;
  }

  function computeBrias(caseObj, bank) {
    var w = weightsFrom(bank);
    var m = caseObj.openingMetrics || {};
    var parts = {
      awardRate: scoreAwardRate(Number(m.awardRatePct) || 0),
      bidderCount: scoreBidderCount(Number(m.bidderCount) || 0),
      pricePattern: scorePricePattern(m.priceIntervals),
      restrictiveCondition: scoreRestrictive(m.restrictiveCondition),
      rebidHikes: scoreRebid(m.rebidHikes),
      negotiatedShift: scoreNegotiated(!!m.negotiatedShift),
    };
    var total = 0;
    Object.keys(parts).forEach(function (k) {
      total += parts[k];
    });
    return {
      parts: parts,
      total: total,
      threshold: w.threshold,
      alert: total >= w.threshold,
      weights: w,
      labels: {
        awardRate: "낙찰률 (" + w.awardRate + ")",
        bidderCount: "응찰업체 수 (" + w.bidderCount + ")",
        pricePattern: "들러리 가격 패턴 (" + w.pricePattern + ")",
        restrictiveCondition: "경쟁제한 조건 (" + w.restrictiveCondition + ")",
        rebidHikes: "유찰·예가 인상 (" + w.rebidHikes + ")",
        negotiatedShift: "수의계약 전환 (" + w.negotiatedShift + ")",
      },
    };
  }

  function won(n) {
    n = Math.round(Number(n) || 0);
    if (n === 0) return "0원";
    if (n >= 100000000) {
      var eok = n / 100000000;
      return (Math.round(eok * 100) / 100).toLocaleString("ko-KR") + "억 원";
    }
    if (n >= 10000) return Math.round(n / 10000).toLocaleString("ko-KR") + "만 원";
    return n.toLocaleString("ko-KR") + "원";
  }

  function unique(arr) {
    return arr.filter(function (v, i, a) {
      return v && a.indexOf(v) === i;
    });
  }

  function duplicates(values) {
    var counts = {};
    values.forEach(function (v) {
      if (!v) return;
      counts[v] = (counts[v] || 0) + 1;
    });
    return Object.keys(counts).filter(function (k) {
      return counts[k] >= 2;
    });
  }

  function typoText(co) {
    return co && co.typoDetail && co.typoDetail.highlight
      ? co.typoDetail.highlight
      : "";
  }

  function bidRates(caseObj) {
    return (caseObj.companies || [])
      .filter(function (c) {
        return Number(c.bidPrice) > 0;
      })
      .map(function (c) {
        return { id: c.id, name: c.firmName, rate: Number(c.bidRatePct), price: Number(c.bidPrice) };
      })
      .sort(function (a, b) {
        return b.rate - a.rate;
      });
  }

  function priceSpread(caseObj) {
    var rows = bidRates(caseObj);
    if (rows.length < 2) {
      return { rows: rows, deltas: [], uniform: false, step: null, cv: 0 };
    }
    var deltas = [];
    for (var i = 0; i < rows.length - 1; i++) {
      deltas.push(Math.round((rows[i].rate - rows[i + 1].rate) * 100) / 100);
    }
    var uniform = deltas.length > 1 && deltas.every(function (d) {
      return Math.abs(d - deltas[0]) < 0.05;
    });
    var mean =
      rows.reduce(function (s, r) {
        return s + r.rate;
      }, 0) / rows.length;
    var variance =
      rows.reduce(function (s, r) {
        return s + Math.pow(r.rate - mean, 2);
      }, 0) / rows.length;
    var cv = mean ? Math.sqrt(variance) / mean : 0;
    return {
      rows: rows,
      deltas: deltas,
      uniform: uniform,
      step: uniform ? deltas[0] : null,
      cv: cv,
    };
  }

  function documentSignals(caseObj) {
    var cos = caseObj.companies || [];
    var phones = duplicates(
      cos.map(function (c) {
        return (c.phone || "").replace(/\s/g, "");
      })
    );
    var authors = duplicates(
      cos.map(function (c) {
        return c.author || "";
      })
    );
    var typos = duplicates(cos.map(typoText));
    var paper = (caseObj.evidencePoints || []).some(function (e) {
      return e.clueType === "paperCompany";
    });
    var manu = (caseObj.evidencePoints || []).some(function (e) {
      return e.clueType === "manufacturerLabel";
    });
    var spec = (caseObj.evidencePoints || []).some(function (e) {
      return e.clueType === "specBreach";
    });
    var pref = (caseObj.evidencePoints || []).some(function (e) {
      return e.clueType === "preferentialPrice";
    });
    var rotate = (caseObj.evidencePoints || []).some(function (e) {
      return e.clueType === "rotatingAwards";
    });
    return {
      phones: phones,
      authors: authors,
      typos: typos,
      paperCompany: paper,
      manufacturer: manu,
      specBreach: spec,
      preferential: pref,
      rotating: rotate,
    };
  }

  function analyze(caseObj, bank) {
    var brias = computeBrias(caseObj, bank);
    var spread = priceSpread(caseObj);
    var docs = documentSignals(caseObj);
    var findings = [];

    if (brias.alert) {
      findings.push({
        level: "warn",
        title: "담합징후 게이지 " + brias.total + "점",
        text: "공정위 BRIAS 지표를 참고한 교육용 점수가 80점 이상입니다. ‘징후 경보’이며 담합 확정이 아닙니다.",
      });
    } else {
      findings.push({
        level: "info",
        title: "담합징후 게이지 " + brias.total + "점",
        text: "80점 미만입니다. 게이지가 낮아도 문서 흔적이나 계약 이행 단서는 따로 살펴야 합니다.",
      });
    }

    if (spread.uniform && spread.step != null) {
      findings.push({
        level: "warn",
        title: "투찰가 일정 간격 " + spread.step + "%p",
        text: "표시된 업체의 투찰률이 같은 간격으로 떨어져 있습니다. 들러리 가격 패턴을 의심해 볼 수 있습니다.",
      });
    } else if (caseObj.openingMetrics && caseObj.openingMetrics.priceIntervals && caseObj.openingMetrics.priceIntervals.nearUniform) {
      findings.push({
        level: "warn",
        title: "일부 회사만 같은 간격 " + (caseObj.openingMetrics.priceIntervals.stepPct || "") + "%p",
        text: caseObj.openingMetrics.priceIntervals.note + " 낙찰예정 업체 바로 위에 붙은 투찰은 들러리 가격일 수 있습니다.",
      });
    } else if (spread.deltas.length) {
      findings.push({
        level: "ok",
        title: "가격 간격은 일정하지 않음",
        text: "인접 투찰률 차이: " + spread.deltas.join(" / ") + "%p. 정확한 등차 패턴으로 보이지는 않습니다.",
      });
    }

    if (docs.typos.length) {
      findings.push({
        level: "warn",
        title: "같은 오타: " + docs.typos.join(", "),
        text: "서로 다른 회사 문서에 동일한 오탈자가 있습니다. 한곳에서 만들어졌을 가능성을 살펴보세요.",
      });
    }
    if (docs.phones.length) {
      findings.push({
        level: "warn",
        title: "같은 연락처",
        text: "전화번호가 겹칩니다: " + docs.phones.join(", "),
      });
    }
    if (docs.authors.length) {
      findings.push({
        level: "warn",
        title: "같은 작성자",
        text: "투찰서 작성자명이 겹칩니다: " + docs.authors.join(", "),
      });
    }
    if (docs.rotating) {
      findings.push({
        level: "warn",
        title: "낙찰 이력 순환·반복 공동 참여",
        text: "이력표에서 승자를 나눠 갖거나 같은 조합이 반복되는 패턴이 있습니다.",
      });
    }
    if (docs.paperCompany) {
      findings.push({
        level: "warn",
        title: "시설공사 · 실체 의심 단서",
        text: "공유오피스·기술자 실체 등 페이퍼컴퍼니 의심 단서는 이 게임에서 시설공사에만 쓰이며, 국토부·지자체 선제 조사 대상으로 표시합니다.",
      });
    }
    if (docs.manufacturer) {
      findings.push({
        level: "alert",
        title: "직접생산·제조 주체 불일치",
        text: "납품 라벨의 제조원이 계약 업체와 다를 수 있습니다. 조달청 계약 이행 점검(제재·환수) 소관에 가깝습니다.",
      });
    }
    if (docs.specBreach) {
      findings.push({
        level: "alert",
        title: "계약 규격 미달 정황",
        text: "시험 성적이나 규격 조건이 계약과 어긋날 수 있습니다. 조달청 제재·환수 소관을 검토하세요.",
      });
    }
    if (docs.preferential) {
      findings.push({
        level: "alert",
        title: "우대가격 유지의무 정황",
        text: "공공 계약 단가보다 시중 판매가가 낮을 수 있습니다. MAS 의무 위반은 조달청 제재 소관입니다.",
      });
    }

    /* v6: 세부 기록 단서(투찰 로그·파일 속성·보증금·산출내역서·임원·하도급·생산 기록)와 겉보기 흔적 */
    var V6_WARN = {
      sameIP: ["같은 IP·단말에서 투찰", "서로 다른 회사가 같은 IP·같은 PC로 몇 초 차이에 투찰했습니다. 한곳에서 투찰했을 가능성을 봅니다."],
      sameFileSaver: ["파일 속성 · 같은 마지막 저장자", "여러 회사 제안서 파일의 마지막 저장자·PC가 같습니다."],
      sameBondAccount: ["입찰보증금 · 같은 출금 계좌", "서로 다른 회사의 입찰보증금이 같은 계좌에서 나갔습니다."],
      sameCalcError: ["산출내역서 · 같은 계산 실수", "단가×수량이 맞지 않는 같은 오기가 두 회사에 똑같이 있습니다."],
      officerLink: ["임원 겸직·관계", "경쟁사끼리 임원이 겹칩니다. 독립적인 경쟁인지 의문이 생깁니다."],
      subcontractKickback: ["낙찰 후 서로 하도급", "낙찰 업체가 들러리 업체에 하도급을 주고받은 기록이 있습니다(대가 의심)."],
      deliberateDisqualify: ["1순위 서류 미제출(고의 실격 의심)", "최저 투찰 1순위가 서류를 내지 않아 상대에게 낙찰이 넘어가는 일이 번갈아 반복됩니다."],
      noFactoryRecord: ["생산 기록 없음", "직접생산 업체인데 해당 기간 생산 기록이 없습니다. 계약 이행 점검 소관입니다."]
    };
    var seen = {}, suspectTypes = [], v6warn = false, v6sanction = false;
    (caseObj.evidencePoints || []).forEach(function (e) {
      if (seen[e.clueType]) return;
      seen[e.clueType] = true;
      if (V6_WARN[e.clueType] && e.role !== "context") {
        findings.push({ level: e.clueType === "noFactoryRecord" ? "alert" : "warn", title: V6_WARN[e.clueType][0], text: V6_WARN[e.clueType][1] });
        if (e.clueType === "noFactoryRecord") v6sanction = true; else v6warn = true;
      } else if (e.role === "suspect") {
        suspectTypes.push(e.label);
      }
    });
    if (suspectTypes.length) {
      var rq = (caseObj.requiredDocs || []).map(function (id) {
        var d = (caseObj.documents || []).filter(function (x) { return x.id === id; })[0];
        return d ? "「" + d.title + "」" : "";
      }).join(", ");
      findings.push({
        level: "info",
        title: "겉보기 흔적 — 자료로 확인 필요",
        text: "‘" + suspectTypes.join("’, ‘") + "’은(는) 그것만으로 담합 근거가 되지 않을 수 있습니다." + (rq ? " 사건기록함의 " + rq + "가 이 흔적을 설명하는지 확인하세요." : "")
      });
    }

    var suggested = "clean";
    var reason = "공개된 설명과 제각각인 가격·연락처를 보면 정상 경쟁 쪽에 가깝습니다.";
    if (docs.manufacturer || docs.specBreach || docs.preferential || v6sanction) {
      suggested = "sanction";
      reason = "계약 이행(직접생산·규격·우대가격) 단서가 있어 ‘제재·환수’를 먼저 검토할 만합니다.";
    } else if (
      brias.alert ||
      spread.uniform ||
      docs.typos.length ||
      docs.phones.length ||
      docs.authors.length ||
      docs.rotating ||
      docs.paperCompany ||
      v6warn
    ) {
      suggested = "referral";
      reason = "개찰 패턴이나 문서 흔적이 있어 ‘공정위 조사의뢰’를 검토할 만합니다. 확정 판단이 아닙니다.";
    }

    return {
      brias: brias,
      spread: spread,
      docs: docs,
      findings: findings,
      suggested: suggested,
      reason: reason,
      disclaimer:
        "조달청 AI 에이전트를 모티브로 한 오프라인 로컬 분석 도우미입니다. 실제 운영 시스템이 아니며, 가격을 예측하지도 않습니다.",
    };
  }

  function judge(caseObj, stamp, opts) {
    opts = opts || {};
    var exp = caseObj.daliExplanation || {};
    if (opts.timeout) {
      return {
        correct: false,
        timeout: true,
        stamp: stamp || null,
        expected: caseObj.verdict,
        points: 0,
        message:
          "시간이 다 되었습니다. 달이: 서두르되, 흔적을 끝까지 보는 연습이 중요합니다. 이 건은 점수를 얻지 못했습니다.",
        outcome: null,
        policyTip: caseObj.policyTip || null,
        combo: 1,
        timingBonus: 0,
      };
    }
    var correct = caseObj.verdict === stamp;
    var key =
      stamp === "referral"
        ? "wrongReferral"
        : stamp === "sanction"
          ? "wrongSanction"
          : "wrongClean";
    var message = correct ? exp.correct || exp.wrongReferral : exp[key] || exp.correct || "";
    var mul = Number(opts.combo) > 0 ? Number(opts.combo) : 1;
    var points = 0;
    if (correct) points = Math.round(100 * mul);
    var timingBonus = correct ? (Number(opts.timingBonus) || 0) : 0;
    points += timingBonus;
    /* v6: 판단 메모 오답은 1회당 20점 감점(정답 도장일 때만, 0점 미만 없음) */
    var stepMistakes = Math.max(0, Number(opts.stepMistakes) || 0);
    var stepPenalty = correct ? Math.min(points, stepMistakes * 20) : 0;
    points -= stepPenalty;
    return {
      correct: correct,
      timeout: false,
      stamp: stamp,
      expected: caseObj.verdict,
      points: points,
      message: message,
      outcome: caseObj.positiveOutcome || null,
      policyTip: caseObj.policyTip || null,
      combo: mul,
      timingBonus: timingBonus,
      stepMistakes: stepMistakes,
      stepPenalty: stepPenalty,
    };
  }

  function caseById(bank, id) {
    var list = (bank && bank.cases) || [];
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === id) return list[i];
    }
    return null;
  }

  function defaultRound(bank) {
    var ids = (bank && bank.meta && bank.meta.defaultRound) || [];
    var out = [];
    ids.forEach(function (id) {
      var c = caseById(bank, id);
      if (c) out.push(c);
    });
    return out;
  }

  global.Engine = {
    WEIGHTS: WEIGHTS,
    weightsFrom: weightsFrom,
    computeBrias: computeBrias,
    analyze: analyze,
    judge: judge,
    won: won,
    priceSpread: priceSpread,
    caseById: caseById,
    defaultRound: defaultRound,
    bidRates: bidRates,
  };
})(window);
