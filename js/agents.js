/* =========================================================
   FindIt AI – Four Specialized Client-Side AI Agents
   (Runs 100% locally in the browser without paid APIs)
   ========================================================= */

(function (global) {
  "use strict";

  // ---------------------------------------------------------
  // 1. IMAGE ANALYSIS AGENT
  //    Uses real HTML5 Canvas pixel sampling for color + dimensions,
  //    combined with clearly labeled simulated AI object tagging.
  // ---------------------------------------------------------
  const ImageAnalysisAgent = {
    name: "Image Analysis Agent",

    classifyRgbColor(r, g, b) {
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      const diff = max - min;

      if (max < 65) return { colorName: "Black / Dark", colorHex: "#1e293b" };
      if (min > 205 && diff < 25) return { colorName: "White / Light", colorHex: "#e2e8f0" };
      if (diff < 28) return { colorName: "Gray / Silver", colorHex: "#94a3b8" };

      if (b >= r && b >= g) return { colorName: "Blue", colorHex: "#2563eb" };
      if (r >= g && r >= b) {
        if (g > 150) return { colorName: "Yellow / Gold", colorHex: "#eab308" };
        return { colorName: "Red / Maroon", colorHex: "#dc2626" };
      }
      if (g >= r && g >= b) return { colorName: "Green", colorHex: "#16a34a" };
      return { colorName: "Multi-tone", colorHex: "#38bdf8" };
    },

    buildSimulatedTags(colorName, category, itemName) {
      const tags = [`${colorName} surface`];
      const catTagMap = {
        "Electronics": ["Portable device", "Hardware casing"],
        "Bags & Bottles": ["Everyday carry", "Container / pack"],
        "ID & Cards": ["Card format", "Campus credential"],
        "Books & Notes": ["Printed material", "Study item"],
        "Keys & Wallets": ["Pocket item", "Metal / fabric trim"],
        "Accessories & Apparel": ["Wearable textile", "Personal accessory"],
        "Other": ["Campus item"]
      };
      const extras = catTagMap[category] || ["Campus object"];
      extras.forEach((t) => tags.push(t));

      const lower = (itemName || "").toLowerCase();
      if (lower.includes("bottle") || lower.includes("flask")) tags.push("Drinkware");
      if (lower.includes("laptop") || lower.includes("macbook")) tags.push("Laptop form");
      if (lower.includes("earbud") || lower.includes("airpod")) tags.push("Compact audio");
      if (lower.includes("key") || lower.includes("lanyard")) tags.push("Keyring / strap");

      return Array.from(new Set(tags)).slice(0, 4);
    },

    analyzeImage(dataUrl, category, itemName) {
      return new Promise((resolve) => {
        if (!dataUrl) {
          resolve(null);
          return;
        }

        const img = new Image();
        img.onload = () => {
          const width = img.naturalWidth || 480;
          const height = img.naturalHeight || 320;
          let colorInfo = { colorName: "Blue", colorHex: "#2563eb" };
          let gridSignature = [];

          try {
            const canvas = document.createElement("canvas");
            const ctx = canvas.getContext("2d");
            canvas.width = 40;
            canvas.height = 40;
            ctx.drawImage(img, 0, 0, 40, 40);
            const pixels = ctx.getImageData(0, 0, 40, 40).data;

            let rSum = 0;
            let gSum = 0;
            let bSum = 0;
            let count = 0;

            for (let i = 0; i < pixels.length; i += 4) {
              const alpha = pixels[i + 3];
              if (alpha > 120) {
                rSum += pixels[i];
                gSum += pixels[i + 1];
                bSum += pixels[i + 2];
                count++;
              }
            }

            if (count > 0) {
              colorInfo = this.classifyRgbColor(
                Math.round(rSum / count),
                Math.round(gSum / count),
                Math.round(bSum / count)
              );
            }

            // 4x4 spatial grid signature (48 normalized RGB channel values)
            const gridCanvas = document.createElement("canvas");
            const gCtx = gridCanvas.getContext("2d");
            gridCanvas.width = 4;
            gridCanvas.height = 4;
            gCtx.drawImage(img, 0, 0, 4, 4);
            const gData = gCtx.getImageData(0, 0, 4, 4).data;
            for (let i = 0; i < gData.length; i += 4) {
              gridSignature.push(gData[i], gData[i + 1], gData[i + 2]);
            }
          } catch (err) {
            // Fallback if browser blocks pixel read
          }

          resolve({
            colorName: colorInfo.colorName,
            colorHex: colorInfo.colorHex,
            resolution: `${width}x${height}`,
            tags: this.buildSimulatedTags(colorInfo.colorName, category, itemName),
            gridSignature,
            simulated: true
          });
        };

        img.onerror = () => {
          resolve({
            colorName: "Unknown",
            colorHex: "#94a3b8",
            resolution: "N/A",
            tags: this.buildSimulatedTags("Neutral", category, itemName),
            simulated: true
          });
        };

        img.src = dataUrl;
      });
    }
  };

  // ---------------------------------------------------------
  // 2. MATCHING AGENT
  //    Local NLP keyword + synonym similarity + category,
  //    location, date, and visual color scoring.
  // ---------------------------------------------------------
  const MatchingAgent = {
    name: "Matching Agent",

    STOP_WORDS: new Set([
      "the", "a", "an", "and", "or", "in", "on", "at", "near", "with", "of",
      "to", "for", "my", "is", "was", "left", "found", "lost", "item", "it",
      "this", "that", "from", "by", "has", "have", "during", "after", "before"
    ]),

    SYNONYMS: {
      bottle: "bottle",
      flask: "bottle",
      hydro: "bottle",
      tumbler: "bottle",
      thermos: "bottle",
      laptop: "laptop",
      macbook: "laptop",
      ultrabook: "laptop",
      notebook: "laptop",
      earbuds: "earbuds",
      earbud: "earbuds",
      airpods: "earbuds",
      headphones: "earbuds",
      textbook: "book",
      book: "book",
      hardcover: "book",
      calculus: "math",
      mathematics: "math",
      hoodie: "hoodie",
      sweatshirt: "hoodie",
      jacket: "hoodie",
      keychain: "keys",
      lanyard: "keys",
      keys: "keys",
      key: "keys",
      matte: "matte",
      black: "dark",
      dark: "dark",
      navy: "blue",
      sky: "blue",
      blue: "blue",
      silver: "gray",
      gray: "gray",
      grey: "gray",
      sleeve: "case",
      case: "case",
      pouch: "case"
    },

    tokenize(text) {
      const raw = String(text || "")
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, " ")
        .split(/\s+/)
        .filter((w) => w.length > 1 && !this.STOP_WORDS.has(w));

      return raw.map((token) => this.SYNONYMS[token] || token);
    },

    computeTokenOverlap(tokensA, tokensB) {
      const setA = new Set(tokensA);
      const setB = new Set(tokensB);
      if (setA.size === 0 || setB.size === 0) return 0;

      let shared = 0;
      setA.forEach((t) => {
        if (setB.has(t)) shared++;
      });

      const unionSize = new Set([...setA, ...setB]).size;
      const jaccard = shared / unionSize;
      const recall = shared / Math.min(setA.size, setB.size);
      return 0.55 * recall + 0.45 * jaccard;
    },

    scoreLocation(locA, locB) {
      const normA = String(locA || "").toLowerCase();
      const normB = String(locB || "").toLowerCase();
      if (!normA || !normB) return 0;
      if (normA === normB) return 1;

      const buildingA = normA.split("-")[0].trim();
      const buildingB = normB.split("-")[0].trim();
      if (buildingA && buildingA === buildingB) return 0.85;

      const wordsA = this.tokenize(normA);
      const wordsB = this.tokenize(normB);
      return this.computeTokenOverlap(wordsA, wordsB);
    },

    scoreDateProximity(dateA, dateB) {
      if (!dateA || !dateB) return 0.5;
      const tA = new Date(dateA).getTime();
      const tB = new Date(dateB).getTime();
      if (Number.isNaN(tA) || Number.isNaN(tB)) return 0.5;
      const diffDays = Math.abs(tA - tB) / (1000 * 60 * 60 * 24);
      if (diffDays <= 1) return 1;
      if (diffDays <= 3) return 0.8;
      if (diffDays <= 7) return 0.5;
      return 0.2;
    },

    computeImageSimilarity(analysisA, analysisB) {
      if (!analysisA || !analysisB) return null;

      let gridSim = 0;
      const vecA = analysisA.gridSignature;
      const vecB = analysisB.gridSignature;

      if (Array.isArray(vecA) && Array.isArray(vecB) && vecA.length === vecB.length && vecA.length > 0) {
        let dot = 0;
        let magA = 0;
        let magB = 0;
        let absDiffSum = 0;

        for (let i = 0; i < vecA.length; i++) {
          dot += vecA[i] * vecB[i];
          magA += vecA[i] * vecA[i];
          magB += vecB[i] * vecB[i];
          absDiffSum += Math.abs(vecA[i] - vecB[i]);
        }

        const cosine = magA > 0 && magB > 0 ? dot / (Math.sqrt(magA) * Math.sqrt(magB)) : 0;
        const colorProximity = 1 - absDiffSum / (vecA.length * 255);
        gridSim = 0.55 * colorProximity + 0.45 * cosine;
      } else {
        gridSim = analysisA.colorName === analysisB.colorName ? 0.8 : 0.25;
      }

      const colorBonus = analysisA.colorName === analysisB.colorName ? 1 : 0.25;
      const tagSim = this.computeTokenOverlap(
        this.tokenize((analysisA.tags || []).join(" ")),
        this.tokenize((analysisB.tags || []).join(" "))
      );

      return Math.max(0, Math.min(1, 0.6 * gridSim + 0.25 * colorBonus + 0.15 * tagSim));
    },

    scorePair(lostItem, foundItem) {
      const lostTokens = this.tokenize(`${lostItem.name} ${lostItem.description}`);
      const foundTokens = this.tokenize(`${foundItem.name} ${foundItem.description}`);
      const textRatio = this.computeTokenOverlap(lostTokens, foundTokens);
      const locRatio = this.scoreLocation(lostItem.location, foundItem.location);
      const dateRatio = this.scoreDateProximity(lostItem.date, foundItem.date);
      const imageRatio = this.computeImageSimilarity(lostItem.imageAnalysis, foundItem.imageAnalysis);
      const sameCategory = lostItem.category === foundItem.category;

      let visualScore = 0;
      let visualMax = 0;
      let textScore = 0;
      let categoryScore = 0;
      let locationScore = 0;
      let dateScore = 0;

      if (imageRatio !== null) {
        // Photo-enabled weights: Visual 35 + Text 30 + Category 15 + Location 12 + Date 8 = 100
        visualMax = 35;
        visualScore = Math.round(imageRatio * 35);
        textScore = Math.round(textRatio * 30);
        categoryScore = sameCategory ? 15 : 2;
        locationScore = Math.round(locRatio * 12);
        dateScore = Math.round(dateRatio * 8);
      } else {
        // Text/metadata weights when photo is unavailable: Text 45 + Category 25 + Location 20 + Date 10 = 100
        textScore = Math.round(textRatio * 45);
        categoryScore = sameCategory ? 25 : 4;
        locationScore = Math.round(locRatio * 20);
        dateScore = Math.round(dateRatio * 10);
      }

      const total = Math.min(
        99,
        Math.max(5, categoryScore + textScore + locationScore + dateScore + visualScore)
      );

      const reasons = [];
      if (imageRatio !== null) {
        reasons.push(`Image similarity ${Math.round(imageRatio * 100)}%`);
      }
      if (sameCategory) {
        reasons.push(`Same category (${lostItem.category})`);
      }
      if (textRatio >= 0.35) {
        reasons.push("Strong description keyword match");
      } else if (textRatio >= 0.18) {
        reasons.push("Partial keyword overlap");
      }
      if (locRatio >= 0.8) {
        reasons.push(`Same campus zone (${lostItem.location.split("-")[0].trim()})`);
      }
      if (dateRatio >= 0.8) {
        reasons.push("Reported within ~1–3 days");
      }
      if (
        lostItem.imageAnalysis &&
        foundItem.imageAnalysis &&
        lostItem.imageAnalysis.colorName === foundItem.imageAnalysis.colorName
      ) {
        reasons.push(`Color match (${lostItem.imageAnalysis.colorName})`);
      }

      return {
        lostId: lostItem.id,
        foundId: foundItem.id,
        lostItem,
        foundItem,
        percentage: total,
        breakdown: {
          category: categoryScore,
          description: textScore,
          location: locationScore,
          date: dateScore,
          visual: visualScore,
          visualMax,
          visualPct: imageRatio !== null ? Math.round(imageRatio * 100) : null,
          textPct: Math.round(textRatio * 100)
        },
        reasons
      };
    },

    findMatches(lostItems, foundItems, minScore = 50) {
      const openLost = lostItems.filter((item) => item.status !== "matched");
      const openFound = foundItems.filter((item) => item.status !== "matched");
      const results = [];

      openLost.forEach((lost) => {
        openFound.forEach((found) => {
          const match = this.scorePair(lost, found);
          if (match.percentage >= minScore) {
            results.push(match);
          }
        });
      });

      return results.sort((a, b) => b.percentage - a.percentage);
    }
  };

  // ---------------------------------------------------------
  // 3. VERIFICATION AGENT
  //    Generates privacy-safe ownership verification questions
  //    WITHOUT ever revealing private identifying details.
  // ---------------------------------------------------------
  const VerificationAgent = {
    name: "Verification Agent",

    // Masks numbers, serials, IDs, emails so private data never leaks
    redactPrivateText(text) {
      return String(text || "")
        .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[redacted email]")
        .replace(/#?[A-Z0-9-]*\d[A-Z0-9-]{2,}/g, "[redacted code]")
        .replace(/\b\d{3,}\b/g, "[redacted number]");
    },

    getBuildingZone(location) {
      return String(location || "Campus").split("-")[0].trim();
    },

    generateQuestions(lostItem, foundItem) {
      const target = foundItem || lostItem;
      const correctZone = this.getBuildingZone(target.location);
      const distractorZones = [
        "Central Library",
        "Engineering Block A",
        "Student Cafeteria",
        "Main Auditorium",
        "Sports Complex",
        "Science Building"
      ].filter((z) => z.toLowerCase() !== correctZone.toLowerCase());

      const zoneOptions = [correctZone, distractorZones[0], distractorZones[1]].sort();

      const expectedColor =
        (target.imageAnalysis && target.imageAnalysis.colorName) || "Blue";
      const distractorColors = [
        "Blue",
        "Gray / Silver",
        "Black / Dark",
        "Red / Maroon",
        "Green"
      ].filter((c) => c !== expectedColor);
      const colorOptions = [expectedColor, distractorColors[0], distractorColors[1]].sort();

      const safeCategory = this.redactPrivateText(target.category);

      return [
        {
          id: "q_zone",
          type: "choice",
          prompt: `1. Around which campus building or zone was this ${safeCategory.toLowerCase()} item lost?`,
          options: zoneOptions,
          expected: correctZone
        },
        {
          id: "q_color",
          type: "choice",
          prompt: "2. Which primary color family best matches your item?",
          options: colorOptions,
          expected: expectedColor
        },
        {
          id: "q_detail",
          type: "text",
          prompt:
            "3. Describe one unique mark, sticker, engraving, or hidden detail inside/on your item (finder's private note is hidden for security):",
          placeholder: "e.g., custom decal, initials on tag, or item inside a pocket..."
        }
      ];
    },

    evaluateAnswers(lostItem, foundItem, answers) {
      const questions = this.generateQuestions(lostItem, foundItem);
      let score = 0;
      const feedback = [];

      // Q1: Zone check (35 pts)
      const q1 = questions[0];
      if (answers.q_zone && answers.q_zone === q1.expected) {
        score += 35;
        feedback.push("Campus zone confirmed (+35%).");
      } else {
        feedback.push("Campus zone did not match the found report.");
      }

      // Q2: Color check (25 pts)
      const q2 = questions[1];
      if (answers.q_color && answers.q_color === q2.expected) {
        score += 25;
        feedback.push("Primary color confirmed (+25%).");
      } else {
        feedback.push("Color selection differed from item record.");
      }

      // Q3: Hidden detail / distinctive feature verification (40 pts)
      const userDetailTokens = MatchingAgent.tokenize(answers.q_detail || "");
      const referencePool = [
        foundItem.privateDetail || "",
        lostItem.secretHint || "",
        foundItem.description || "",
        lostItem.description || ""
      ].join(" ");
      const referenceTokens = new Set(MatchingAgent.tokenize(referencePool));

      let matchedClues = 0;
      userDetailTokens.forEach((token) => {
        if (referenceTokens.has(token)) matchedClues++;
      });

      if (matchedClues >= 2) {
        score += 40;
        feedback.push("Distinctive ownership detail verified (+40%).");
      } else if (matchedClues === 1) {
        score += 25;
        feedback.push("Partial distinctive clue matched (+25%).");
      } else {
        feedback.push("Distinctive detail could not be verified against hidden notes.");
      }

      return {
        score,
        passed: score >= 60,
        feedback
      };
    }
  };

  // ---------------------------------------------------------
  // 4. NOTIFICATION AGENT
  //    Creates persistent alerts and live toast messages.
  // ---------------------------------------------------------
  const NotificationAgent = {
    name: "Notification Agent",

    dispatchMatchAlerts(state, matches) {
      let addedCount = 0;
      matches.forEach((m) => {
        if (m.percentage < 55) return;
        const alreadyExists = state.notifications.some(
          (n) => n.kind === "match" && n.lostId === m.lostId && n.foundId === m.foundId
        );
        if (!alreadyExists) {
          state.nextIdCounter += 1;
          state.notifications.unshift({
            id: `N-${state.nextIdCounter}`,
            kind: "match",
            title: `${m.percentage}% Match Found: ${m.lostItem.name}`,
            message: `Matching Agent paired Lost #${m.lostId} with Found #${m.foundId} near ${m.foundItem.location}.`,
            lostId: m.lostId,
            foundId: m.foundId,
            read: false,
            createdAt: "Just now"
          });
          addedCount++;
        }
      });
      return addedCount;
    },

    dispatchVerifiedAlert(state, lostItem, foundItem) {
      state.nextIdCounter += 1;
      const notif = {
        id: `N-${state.nextIdCounter}`,
        kind: "verified",
        title: `Ownership Verified: ${lostItem.name}`,
        message: `Verification Agent confirmed ownership for #${lostItem.id} & #${foundItem.id}. Pickup ready at Campus Security Desk.`,
        lostId: lostItem.id,
        foundId: foundItem.id,
        read: false,
        createdAt: "Just now"
      };
      state.notifications.unshift(notif);
      return notif;
    }
  };

  global.FindItAgents = {
    ImageAnalysisAgent,
    MatchingAgent,
    VerificationAgent,
    NotificationAgent
  };
})(window);
