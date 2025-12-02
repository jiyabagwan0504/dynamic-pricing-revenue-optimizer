/* global __app_id __firebase_config __initial_auth_token */
import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer, BarChart, Bar, ReferenceLine } from 'recharts';
import { TrendingUp, TrendingDown, Users, DollarSign, Brain, RefreshCw, Loader2, Gauge, Clock, CalendarCheck, Save, Trash2, ListChecks, Target, CheckCircle, MapPin, Activity, Globe } from 'lucide-react';
// Import Firebase modules for persistence
import { initializeApp } from 'firebase/app';
import { getAuth, signInAnonymously, signInWithCustomToken, onAuthStateChanged } from 'firebase/auth';
import { getFirestore, collection, addDoc, onSnapshot, query, serverTimestamp, deleteDoc, doc, updateDoc } from 'firebase/firestore';

const seasonOptions = [
  { name: "Low Season", factor: 0.8 },
  { name: "Shoulder Season", factor: 1.0 },
  { name: "Peak Season", factor: 1.2 },
  { name: "Holiday Peak", factor: 1.4 }
];
const daysOfWeek = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const TOTAL_ROOMS = 200; // Fixed total capacity for group calculation
const MIN_LOS_OCCUPANCY_THRESHOLD = 85; // Occupancy % that triggers LOS premium
const SIMULATION_TRIALS = 1000; // Number of trials for Monte Carlo
const OCCUPANCY_STD_DEV = 8; // Standard deviation (in %) for Monte Carlo demand variability

// --- MONTE CARLO UTILITY FUNCTIONS ---
// Function to generate a normally distributed random number using the Box-Muller transform
const boxMullerRandom = () => {
  let u = 0, v = 0;
  // Converting [0,1) to (0,1)
  while (u === 0) u = Math.random(); 
  while (v === 0) v = Math.random();
  return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
};

// Generates a random number from a Normal distribution
const getNormalRandom = (mean, stdDev) => {
  return mean + stdDev * boxMullerRandom();
};
// --- END MONTE CARLO UTILITY FUNCTIONS ---


// --- PURE PRICING LOGIC HELPER FUNCTION ---
// Extracted pricing logic into a pure function for use by both the main component and the Monte Carlo simulation.
const calculatePrice = (inputs) => {
    const { 
        basePrice, occupancyRate, seasonFactor, eventImpact, competitorPrice, dayOfWeek, 
        deluxePremium, suitePremium, leadTime, minPriceCap, maxPriceCap, 
        groupBlockRooms, competitorWeight, minLosPremium 
    } = inputs;
    
    const dayFactor = dayOfWeek.includes('Saturday') || dayOfWeek.includes('Sunday') ? 1.15 : 1.0;

    // 1. Occupancy Adjustment: high occupancy drives price up, low occupancy drives price down
    const occupancyAdjustment = (occupancyRate - 75) / 100 * 0.1; 
    let calculatedPrice = basePrice * seasonFactor * dayFactor;
    calculatedPrice *= (1 + occupancyAdjustment);
    
    // 2. Lead Time Adjustment (Demand Forecasting)
    const leadTimeAdjustment = (30 - leadTime) * 0.002;
    calculatedPrice *= (1 + leadTimeAdjustment);

    // 3. Group Block Adjustment
    const groupPressure = groupBlockRooms / TOTAL_ROOMS * 0.5; 
    calculatedPrice *= (1 + groupPressure);

    // 4. Length of Stay (LOS) Adjustment
    const isLosEnforced = occupancyRate >= MIN_LOS_OCCUPANCY_THRESHOLD;
    if (isLosEnforced) {
        calculatedPrice *= (1 + minLosPremium / 100);
    }

    // 5. Add event impact directly
    calculatedPrice += eventImpact;
    
    // 6. Competitor adjustment 
    const currentCompetitorWeight = competitorWeight / 100;
    const competitorDifference = competitorPrice - calculatedPrice;
    calculatedPrice += competitorDifference * currentCompetitorWeight; 

    // 7. Apply Hard Constraints
    calculatedPrice = Math.max(minPriceCap, calculatedPrice); 
    calculatedPrice = Math.min(maxPriceCap, calculatedPrice);
    
    const finalStandardPrice = Math.round(calculatedPrice);
    
    // 8. Calculate RevPAR
    const currentOccupancyDecimal = Math.max(0, Math.min(1, occupancyRate / 100)); // Clamp occupancy at 0-100%
    const calculatedRevPAR = Math.round(finalStandardPrice * currentOccupancyDecimal);
    
    // Return all necessary outputs
    return { 
        standardPrice: finalStandardPrice, 
        revPAR: calculatedRevPAR,
        isLosEnforced: isLosEnforced,
        // Calculate other prices for full output object
        deluxePrice: Math.round(calculatedPrice * (1 + deluxePremium / 100)),
        suitePrice: Math.round(calculatedPrice * (1 + suitePremium / 100)),
        priceChange: ((finalStandardPrice - 200) / 200 * 100).toFixed(1)
    };
};
// --- END PURE PRICING LOGIC HELPER FUNCTION ---


const BuildingIcon = (props) => (
  <svg {...props} xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect width="16" height="20" x="4" y="2" rx="2" ry="2"/><path d="M9 13h6"/><path d="M9 17h6"/><path d="M9 9h6"/></svg>
);

const WelcomeScreen = ({ onContinue }) => {
  const [isAttemptingContinue, setIsAttemptingContinue] = useState(false);

  const handleContinue = () => {
    setIsAttemptingContinue(true);
    onContinue(); 
  }

  return (
    <div className="min-h-screen flex flex-col items-center justify-center p-4 bg-gray-50">
      <div className="max-w-xl w-full bg-white shadow-2xl rounded-xl p-8 md:p-12 text-center transform transition duration-500 hover:scale-[1.01]">
        
        <div className="flex justify-center mb-6">
          <div className="p-4 bg-indigo-100 rounded-full text-indigo-600 shadow-inner">
            <BuildingIcon className="w-10 h-10" />
          </div>
        </div>
        
        <h1 className="text-4xl md:text-5xl font-extrabold text-gray-900 mb-3 tracking-tight">
          Welcome to the Dynamic Pricing Engine
        </h1>
        <p className="text-xl text-indigo-600 font-semibold mb-6">
          Hotel Revenue Optimization Tool
        </p>
        
        <p className="text-gray-600 mb-8 leading-relaxed">
          Unlock maximum revenue potential by leveraging real-time data, competitor analysis, and advanced AI recommendations for dynamic room pricing strategies.
        </p>

        <button
          onClick={handleContinue}
          disabled={isAttemptingContinue}
          className="w-full sm:w-auto px-10 py-3 bg-indigo-600 text-white font-bold rounded-lg shadow-lg hover:bg-indigo-700 transition duration-300 ease-in-out transform hover:scale-105 focus:outline-none focus:ring-4 focus:ring-indigo-500 focus:ring-opacity-50 disabled:opacity-70"
        >
          {isAttemptingContinue ? 'Starting...' : 'Continue to Engine'}
        </button>
      </div>
      
      <footer className="mt-8 text-sm text-gray-500">
        &copy; 2025 AI Based Dynamic Pricing Solutions
      </footer>
    </div>
  );
};

const HotelPricingEngine = () => {
  // Core Pricing Inputs
  const [basePrice, setBasePrice] = useState(200);
  const [occupancyRate, setOccupancyRate] = useState(75);
  const [seasonFactor, setSeasonFactor] = useState(1.0);
  const [eventImpact, setEventImpact] = useState(20);
  const [competitorPrice, setCompetitorPrice] = useState(220);
  const [dayOfWeek, setDayOfWeek] = useState("Wednesday");
  const [deluxePremium, setDeluxePremium] = useState(25);
  const [suitePremium, setSuitePremium] = useState(50);
  
  // Reliability Inputs (Demand Forecasting & Constraints)
  const [leadTime, setLeadTime] = useState(30); // Days until stay
  const [minPriceCap, setMinPriceCap] = useState(150);
  const [maxPriceCap, setMaxPriceCap] = useState(400);

  // Advanced Reliability Inputs
  const [groupBlockRooms, setGroupBlockRooms] = useState(10); 
  const [competitorWeight, setCompetitorWeight] = useState(10); 
  const [minLosPremium, setMinLosPremium] = useState(5); 
  const [marketCity, setMarketCity] = useState("Chicago"); 

  // AI & State Management
  const [loading, setLoading] = useState(false);
  const [aiRecommendation, setAiRecommendation] = useState(null);
  const [aiSources, setAiSources] = useState([]); 
  const [message, setMessage] = useState('');
  
  // Firestore State Management
  const [db, setDb] = useState(null);
  const [userId, setUserId] = useState(null);
  const [scenarios, setScenarios] = useState([]);
  const [publicFeed, setPublicFeed] = useState([]); // NEW: Public Feed State
  const [isAuthReady, setIsAuthReady] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [publishToFeed, setPublishToFeed] = useState(false); // NEW: Publish toggle
  
  // Calibration State
  const [calibratedBasePrice, setCalibratedBasePrice] = useState(null);
  const [isCalibrating, setIsCalibrating] = useState(false);
  
  // Monte Carlo Simulation State
  const [isSimulating, setIsSimulating] = useState(false);
  const [simulationResults, setSimulationResults] = useState(null);


  const [priceHistory, setPriceHistory] = useState([
    { day: 'Mon', price: 200, occupancy: 70, competitor: 210, revPAR: Math.round(200 * 0.70) },
    { day: 'Tue', price: 205, occupancy: 75, competitor: 205, revPAR: Math.round(205 * 0.75) },
    { day: 'Wed', price: 210, occupancy: 80, competitor: 200, revPAR: Math.round(210 * 0.80) },
  ]);
  
  // UseMemo now calls the pure helper function
  const { standardPrice, deluxePrice, suitePrice, priceChange, revPAR, isLosEnforced } = useMemo(() => {
    const inputs = {
        basePrice, occupancyRate, seasonFactor, eventImpact, competitorPrice, dayOfWeek, 
        deluxePremium, suitePremium, leadTime, minPriceCap, maxPriceCap, 
        groupBlockRooms, competitorWeight, minLosPremium 
    };
    
    // Call the pure calculation function
    const results = calculatePrice(inputs);

    const initialPrice = 200; // Reference price for change calculation
    const change = ((results.standardPrice - initialPrice) / initialPrice * 100).toFixed(1);

    return { 
      standardPrice: results.standardPrice, 
      deluxePrice: results.deluxePrice,
      suitePrice: results.suitePrice,
      priceChange: Number(change),
      revPAR: results.revPAR,
      isLosEnforced: results.isLosEnforced
    };
  }, [basePrice, occupancyRate, seasonFactor, eventImpact, competitorPrice, dayOfWeek, deluxePremium, suitePremium, leadTime, minPriceCap, maxPriceCap, groupBlockRooms, competitorWeight, minLosPremium]); 


  // **********************************
  // 1. FIREBASE AUTHENTICATION & SETUP 
  // **********************************
  useEffect(() => {
      try {
          // Explicitly define appId here to use in paths
          const appId = typeof __app_id !== 'undefined' ? __app_id : 'default-app-id';
          const firebaseConfig = JSON.parse(typeof __firebase_config !== 'undefined' ? __firebase_config : '{}');
          const initialAuthToken = typeof __initial_auth_token !== 'undefined' ? __initial_auth_token : null;

          if (Object.keys(firebaseConfig).length === 0) {
              console.error("Firebase config not available. Persistence disabled.");
              setIsAuthReady(true); // Allow app to run without persistence
              return;
          }

          const app = initializeApp(firebaseConfig);
          const firestore = getFirestore(app);
          const userAuth = getAuth(app);
          
          setDb(firestore);

          const unsubscribe = onAuthStateChanged(userAuth, async (user) => {
              if (user) {
                  setUserId(user.uid);
                  setIsAuthReady(true);
              } else {
                  if (initialAuthToken) {
                      await signInWithCustomToken(userAuth, initialAuthToken);
                  } else {
                      await signInAnonymously(userAuth);
                  }
              }
          });

          return () => unsubscribe();
      } catch (e) {
          console.error("Firebase Initialization Error:", e);
          setMessage("Error initializing Firebase. Persistence is unavailable.");
          setIsAuthReady(true);
      }
  }, []);

  // **********************************
  // 2. FIREBASE LISTENERS (Private and Public)
  // **********************************
  useEffect(() => {
      // Guard against running before authentication is complete
      if (!isAuthReady || !db || !userId) return;

      const appId = typeof __app_id !== 'undefined' ? __app_id : 'default-app-id';
      
      // A. Private Scenarios (User's personal saved data)
      const scenariosPath = `artifacts/${appId}/users/${userId}/pricing_scenarios`;
      try {
          const qScenarios = query(collection(db, scenariosPath));
          const unsubscribeScenarios = onSnapshot(qScenarios, (snapshot) => {
              const loadedScenarios = snapshot.docs.map(doc => ({
                  id: doc.id,
                  ...doc.data()
              }));
              loadedScenarios.sort((a, b) => (b.timestamp?.toDate() || 0) - (a.timestamp?.toDate() || 0));
              setScenarios(loadedScenarios);
          }, (error) => {
              console.error("Error listening to private scenarios:", error);
          });

          // B. Public Feed (Read by all users)
          const publicFeedPath = `artifacts/${appId}/public/data/pricing_feed`;
          const qPublicFeed = query(collection(db, publicFeedPath));
          const unsubscribePublicFeed = onSnapshot(qPublicFeed, (snapshot) => {
            const loadedFeed = snapshot.docs.map(doc => ({
                id: doc.id,
                ...doc.data()
            }));
            loadedFeed.sort((a, b) => (b.timestamp?.toDate() || 0) - (a.timestamp?.toDate() || 0));
            setPublicFeed(loadedFeed.slice(0, 10)); // Limit public feed to latest 10
          }, (error) => {
            console.error("Error listening to public feed:", error);
          });


          return () => {
            unsubscribeScenarios();
            unsubscribePublicFeed();
          };

      } catch (e) {
          console.error("Firestore Listener Setup Error:", e);
      }
  }, [isAuthReady, db, userId]);
  
  // **********************************
  // 3. FIREBASE SCENARIO HANDLERS
  // **********************************

  const saveScenario = useCallback(async () => {
    if (!db || !userId) {
        setMessage("Database not ready. Please wait for authentication.");
        return;
    }
    setIsSaving(true);

    const appId = typeof __app_id !== 'undefined' ? __app_id : 'default-app-id';
    const scenariosPath = `artifacts/${appId}/users/${userId}/pricing_scenarios`;
    const publicFeedPath = `artifacts/${appId}/public/data/pricing_feed`;
    
    const scenarioData = {
        timestamp: serverTimestamp(),
        scenarioName: `Scenario ${scenarios.length + 1}`,
        // Inputs
        basePrice, occupancyRate, seasonFactor, eventImpact, competitorPrice, dayOfWeek, deluxePremium, suitePremium,
        leadTime, minPriceCap, maxPriceCap, groupBlockRooms, competitorWeight, minLosPremium, marketCity, 
        // Outputs (for quick reference)
        standardPrice, deluxePrice, suitePrice, revPAR, isLosEnforced,
        // User Info (for public feed tracking)
        publisherId: userId,
        // NEW FIELD: Flag to track if it's published
        isPublic: publishToFeed 
    };

    try {
        // 1. Save to Private Scenarios
        const newScenarioRef = await addDoc(collection(db, scenariosPath), scenarioData);
        
        // 2. Optionally publish to Public Feed
        if (publishToFeed) {
            // Create a simplified public entry
            const publicData = {
                ...scenarioData,
                // Remove heavy inputs, keep only key metrics for the public feed
                basePrice, occupancyRate, standardPrice, revPAR, marketCity, leadTime,
                originalScenarioId: newScenarioRef.id // Link to the user's private copy
            };
            await addDoc(collection(db, publicFeedPath), publicData);
            setMessage(`Scenario saved AND published successfully! Calculated Price: $${standardPrice}`);
        } else {
             setMessage(`Scenario saved privately! Calculated Price: $${standardPrice}`);
        }
        
    } catch (e) {
        console.error("Error saving document: ", e);
        setMessage("Failed to save scenario to database.");
    } finally {
      setIsSaving(false);
      setPublishToFeed(false); // Reset publish toggle
    }
  }, [basePrice, occupancyRate, seasonFactor, eventImpact, competitorPrice, dayOfWeek, deluxePremium, suitePremium, leadTime, minPriceCap, maxPriceCap, groupBlockRooms, competitorWeight, minLosPremium, marketCity, standardPrice, deluxePrice, suitePrice, revPAR, isLosEnforced, db, userId, scenarios.length, publishToFeed]);

  const loadScenario = useCallback((scenario) => {
      setBasePrice(scenario.basePrice);
      setOccupancyRate(scenario.occupancyRate);
      setSeasonFactor(scenario.seasonFactor);
      setEventImpact(scenario.eventImpact);
      setCompetitorPrice(scenario.competitorPrice);
      setDayOfWeek(scenario.dayOfWeek);
      setDeluxePremium(scenario.deluxePremium);
      setSuitePremium(scenario.suitePremium);
      setLeadTime(scenario.leadTime);
      setMinPriceCap(scenario.minPriceCap);
      setMaxPriceCap(scenario.maxPriceCap);
      setGroupBlockRooms(scenario.groupBlockRooms);
      setCompetitorWeight(scenario.competitorWeight);
      setMinLosPremium(scenario.minLosPremium);
      setMarketCity(scenario.marketCity || "Chicago"); 
      setCalibratedBasePrice(null); 
      setSimulationResults(null); 
      setMessage(`Scenario '${scenario.scenarioName}' loaded successfully. Price: $${scenario.standardPrice}`);
  }, []);

  const deleteScenario = useCallback(async (id) => {
    if (!db || !userId) return;

    const appId = typeof __app_id !== 'undefined' ? __app_id : 'default-app-id';
    const scenariosPath = `artifacts/${appId}/users/${userId}/pricing_scenarios`;

    try {
      // NOTE: This only deletes the private copy. Deleting the public feed copy would require 
      // finding the corresponding entry via the originalScenarioId, which is complex 
      // and not strictly necessary for this demo's scope.
      await deleteDoc(doc(db, scenariosPath, id));
      setMessage("Scenario deleted successfully.");
    } catch (e) {
      console.error("Error deleting document: ", e);
      setMessage("Failed to delete scenario.");
    }
  }, [db, userId]);


  // **********************************
  // 4. PRICE CALIBRATION LOGIC
  // **********************************
  const runPriceCalibration = useCallback(() => {
    setIsCalibrating(true);
    setCalibratedBasePrice(null);
    setMessage("Running Time-Series Calibration simulation...");

    setTimeout(() => {
        let historicalPrices = [];
        historicalPrices = [...priceHistory.map(p => p.price)];
        
        const scenarioPrices = scenarios.map(s => s.standardPrice);
        historicalPrices = [...historicalPrices, ...scenarioPrices];

        if (historicalPrices.length === 0) {
            setMessage("Not enough data to run calibration. Save at least one scenario first.");
            setIsCalibrating(false);
            return;
        }

        // --- SIMULATED EXPONENTIAL SMOOTHING (Weighted Average) ---
        const recentCount = 5;
        let weightedSum = 0;
        let totalWeight = 0;

        historicalPrices.slice(-recentCount).forEach(price => {
            weightedSum += price * 0.6;
            totalWeight += 0.6;
        });

        historicalPrices.slice(0, historicalPrices.length - recentCount).forEach(price => {
            weightedSum += price * 0.4;
            totalWeight += 0.4;
        });
        
        // Apply a slight upward bias (1.02)
        const recommendedPrice = Math.round((weightedSum / totalWeight) * 1.02);

        setCalibratedBasePrice(recommendedPrice);
        setMessage(`Calibration Complete! Suggested Base Price of $${recommendedPrice} derived from ${historicalPrices.length} data points.`);
        setIsCalibrating(false);
    }, 1500); // 1.5 second simulated delay

  }, [priceHistory, scenarios]); 

  const applyCalibratedPrice = useCallback(() => {
    if (calibratedBasePrice) {
        setBasePrice(calibratedBasePrice);
        setCalibratedBasePrice(null); 
        setMessage(`Base Price updated to $${calibratedBasePrice} based on calibration.`);
    }
  }, [calibratedBasePrice]);
  
  
  // **********************************
  // 5. MONTE CARLO SIMULATION LOGIC
  // **********************************
  const runMonteCarloSimulation = useCallback(() => {
    setIsSimulating(true);
    setSimulationResults(null);
    setMessage(`Running Monte Carlo simulation over ${SIMULATION_TRIALS} trials...`);

    setTimeout(() => {
        const prices = [];
        const revPARs = [];

        const staticInputs = {
            basePrice, seasonFactor, eventImpact, competitorPrice, dayOfWeek, 
            deluxePremium, suitePremium, leadTime, minPriceCap, maxPriceCap, 
            groupBlockRooms, competitorWeight, minLosPremium 
        };

        for (let i = 0; i < SIMULATION_TRIALS; i++) {
            let simulatedOccupancy = getNormalRandom(occupancyRate, OCCUPANCY_STD_DEV);
            simulatedOccupancy = Math.round(Math.max(0, Math.min(100, simulatedOccupancy))); 

            const trialInputs = {
                ...staticInputs,
                occupancyRate: simulatedOccupancy
            };

            const result = calculatePrice(trialInputs);
            prices.push(result.standardPrice);
            revPARs.push(result.revPAR);
        }

        prices.sort((a, b) => a - b);
        revPARs.sort((a, b) => a - b);

        const sumPrice = prices.reduce((acc, p) => acc + p, 0);
        const sumRevPAR = revPARs.reduce((acc, r) => acc + r, 0);
        
        const expectedPrice = Math.round(sumPrice / SIMULATION_TRIALS);
        const expectedRevPAR = Math.round(sumRevPAR / SIMULATION_TRIALS);

        const worstCasePrice = prices[Math.floor(SIMULATION_TRIALS * 0.10)];
        const bestCasePrice = prices[Math.floor(SIMULATION_TRIALS * 0.90)];
        
        const worstCaseRevPAR = revPARs[Math.floor(SIMULATION_TRIALS * 0.10)];
        const bestCaseRevPAR = revPARs[Math.floor(SIMULATION_TRIALS * 0.90)];

        setSimulationResults({
            expectedPrice, worstCasePrice, bestCasePrice, expectedRevPAR, worstCaseRevPAR, bestCaseRevPAR
        });

        setMessage(`Monte Carlo simulation complete! Analyzed ${SIMULATION_TRIALS} potential demand scenarios.`);
        setIsSimulating(false);
    }, 1000); 

  }, [basePrice, occupancyRate, seasonFactor, eventImpact, competitorPrice, dayOfWeek, deluxePremium, suitePremium, leadTime, minPriceCap, maxPriceCap, groupBlockRooms, competitorWeight, minLosPremium]);
  

  // **********************************
  // 6. AI RECOMMENDATION LOGIC
  // **********************************

  const getAIRecommendation = useCallback(async () => {
    setLoading(true);
    setAiRecommendation(null);
    setAiSources([]); 
    setMessage('Generating AI insights...');
    
    const apiKey = "AIzaSyBZxdO3lbgaG_BMcoJtBuxt8zhs9HmN1IA"; 
    
    const prompt = `As a hotel revenue management expert, analyze this pricing scenario for a standard room. Focus heavily on external market conditions for a booking in **${marketCity}** with a lead time of **${leadTime} days**.
- Market City: ${marketCity}
- Days Until Stay (Lead Time): ${leadTime} days
- Base Price: $${basePrice}
- Current Occupancy: ${occupancyRate}%
- Group Block Rooms: ${groupBlockRooms} rooms (out of ${TOTAL_ROOMS} total)
- Competitor Price Weight (Elasticity): ${competitorWeight}%
- Min LOS Premium Applied: ${isLosEnforced ? `YES, adding ${minLosPremium}% premium` : 'NO'} (Threshold: ${MIN_LOS_OCCUPANCY_THRESHOLD}%)
- Competitor Price: $${competitorPrice}
- Price Constraints (Reliability Caps): Min $${minPriceCap} / Max $${maxPriceCap}
- **Calculated Standard Price:** $${standardPrice}
- **Calculated RevPAR:** $${revPAR}

Based on all factors, including any current real-time market events found in **${marketCity}** for this time frame (which should be considered a significant demand driver), provide a brief, professional recommendation (2-3 concise sentences) on pricing strategy. Justify whether the calculated Standard Price ($${standardPrice}) is optimal given the market context, constrained inventory (group blocks), and the resulting RevPAR.`;

    const apiUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-09-2025:generateContent?key=${apiKey}`;

    const payload = {
      contents: [{ parts: [{ text: prompt }] }],
      tools: [{ "google_search": {} }], 
      systemInstruction: {
        parts: [{ text: "You are a hotel revenue management AI. Provide a brief, professional recommendation (2-3 concise sentences) based on the user's pricing scenario analysis, focusing on the revenue (RevPAR), constraints, and real-time market events." }]
      },
      generationConfig: { 
        maxOutputTokens: 1000,
        temperature: 0.1 
      } 
    };
    
    let recommendation = null; 
    let sources = []; 
    let attempts = 0;
    const maxAttempts = 3;
    let success = false;
    let finalStatus = null; 

    while (attempts < maxAttempts) {
      try {
        const response = await fetch(apiUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        
        if (response.status === 429 && attempts < maxAttempts - 1) {
          console.warn(`Attempt ${attempts + 1} failed with 429. Retrying in ${Math.pow(2, attempts)}s...`);
          await new Promise(resolve => setTimeout(resolve, Math.pow(2, attempts) * 1000));
          attempts++;
          continue;
        }
        
        if (!response.ok) {
           finalStatus = response.status;
           const errorBody = await response.text();
           console.error(`[AI Error] Attempt ${attempts + 1}: API returned status ${response.status}. Body:`, errorBody);
           throw new Error(`API returned status ${response.status}`);
        }

        const result = await response.json();
        const candidate = result.candidates?.[0]; 
        const generatedText = candidate?.content?.parts?.[0]?.text;
        
        if (generatedText) {
             recommendation = generatedText;
             success = true;

             const groundingMetadata = candidate.groundingMetadata;
             if (groundingMetadata && groundingMetadata.groundingAttributions) {
                 sources = groundingMetadata.groundingAttributions
                     .map(attribution => ({
                         uri: attribution.web?.uri,
                         title: attribution.web?.title,
                     }))
                     .filter(source => source.uri && source.title); 
             }
             break; 
        } else {
             finalStatus = "NO_TEXT";
             const finishReason = candidate?.finishReason || 'UNKNOWN';
             const safetyRatings = candidate?.safetyRatings || [];
             console.error(`[AI Error] Attempt ${attempts + 1}: API returned result but no text. Finish Reason: ${finishReason}, Safety Ratings:`, safetyRatings, "Full Result:", result);
             throw new Error(`API returned no text (Reason: ${finishReason}).`);
        }

      } catch (error) {
        if (!finalStatus) {
            finalStatus = "FETCH_ERROR";
        }
        console.error(`[AI Error] Attempt ${attempts + 1} failed due to fetch/parsing error:`, error);
        if (attempts < maxAttempts - 1) {
          attempts++;
          await new Promise(resolve => setTimeout(resolve, Math.pow(2, attempts) * 1000)); 
          continue;
        }
        break; 
      }
    }
    
    setLoading(false);

    if (success) {
        setAiRecommendation(recommendation);
        setAiSources(sources); 
        setMessage('AI recommendation generated successfully. Check sources below for external data.');
    } else {
        let failureMessage = `The AI service is currently unavailable. (Error Code: ${finalStatus || 'Unknown'})`;
        if (finalStatus === 429) {
            failureMessage = "Rate Limited (Error 429): Too many requests. Please wait a moment and try again.";
        } else if (finalStatus === "FETCH_ERROR") {
             failureMessage = "Connection Error: Failed to reach the AI service endpoint after multiple attempts.";
        }
        
        setAiRecommendation(failureMessage);
        setAiSources([]);
        setMessage('Failed to generate AI recommendation. The pricing logic remains fully functional.');
    }
  }, [basePrice, occupancyRate, seasonFactor, eventImpact, competitorPrice, dayOfWeek, deluxePremium, suitePremium, standardPrice, deluxePrice, leadTime, minPriceCap, maxPriceCap, revPAR, groupBlockRooms, competitorWeight, minLosPremium, isLosEnforced, marketCity]); 

  // Effect to update price history for charts 
  useEffect(() => {
    const newEntry = {
      day: dayOfWeek.substring(0, 3),
      price: standardPrice,
      occupancy: occupancyRate,
      competitor: competitorPrice,
      revPAR: revPAR
    };
    
    setPriceHistory(prev => {
      const existingIndex = prev.findIndex(entry => entry.day === newEntry.day);
      let updated;
      if (existingIndex !== -1) {
        updated = prev.map((entry, index) => index === existingIndex ? newEntry : entry);
      } else {
        updated = [...prev, newEntry];
      }
      
      const sortedHistory = daysOfWeek
        .map(fullDay => fullDay.substring(0, 3))
        .map(shortDay => updated.find(entry => entry.day === shortDay))
        .filter(entry => entry !== undefined);
      
      return sortedHistory; 
    });
  }, [standardPrice, occupancyRate, competitorPrice, dayOfWeek, revPAR]);

  const getTimeString = (timestamp) => {
    if (timestamp && timestamp.toDate) {
      return timestamp.toDate().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
    }
    return 'Loading...';
  };
  
  const getDateString = (timestamp) => {
    if (timestamp && timestamp.toDate) {
      return timestamp.toDate().toLocaleDateString('en-US');
    }
    return '';
  };


  return (
    <div className="min-h-screen bg-gradient-to-br from-blue-50 to-indigo-100 p-6 font-inter">
      <div className="max-w-7xl mx-auto">
        <div className="bg-white rounded-2xl shadow-2xl p-8 mb-6">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between mb-6 gap-4">
            <div>
              <h1 className="text-4xl font-bold text-gray-800 flex items-center gap-3">
                <Brain className="text-indigo-600" size={40} />
                Dynamic Pricing Dashboard
              </h1>
            </div>
            
            <div className="flex flex-wrap gap-3">
                <div className="flex items-center space-x-2">
                    <label htmlFor="publish-toggle" className="text-sm font-medium text-gray-700">Publish to Feed?</label>
                    <input
                        id="publish-toggle"
                        type="checkbox"
                        checked={publishToFeed}
                        onChange={(e) => setPublishToFeed(e.target.checked)}
                        className="h-5 w-5 text-green-600 border-gray-300 rounded focus:ring-green-500 cursor-pointer"
                    />
                </div>
              <button
                onClick={saveScenario}
                disabled={!isAuthReady || isSaving}
                className="bg-green-600 text-white px-4 py-3 rounded-lg hover:bg-green-700 transition flex items-center gap-2 disabled:opacity-50 min-w-[140px]"
              >
                {isSaving ? <Loader2 className="animate-spin" size={20} /> : <Save size={20} />}
                {isSaving ? 'Saving...' : (publishToFeed ? 'Save & Publish' : 'Save Scenario')}
              </button>
              <button
                onClick={getAIRecommendation}
                disabled={loading}
                className="bg-indigo-600 text-white px-6 py-3 rounded-lg hover:bg-indigo-700 transition flex items-center gap-2 disabled:opacity-50 min-w-[200px]"
              >
                {loading ? <Loader2 className="animate-spin" size={20} /> : <Brain size={20} />}
                {loading ? 'Analyzing...' : 'Get AI Insights'}
              </button>
            </div>
          </div>

          {/* Pricing Metrics and Status */}
          <div className="grid grid-cols-1 md:grid-cols-5 gap-4 mb-8">
            {/* Standard Price */}
            <div className="bg-gradient-to-br from-green-500 to-green-600 rounded-xl p-6 text-white flex flex-col justify-between min-h-[140px] md:col-span-1">
              <div>
                <div className="flex items-center justify-between mb-2">
                  <DollarSign size={24} />
                  <span className={`flex items-center gap-1 text-sm ${priceChange >= 0 ? 'text-green-100' : 'text-red-100'}`}>
                    {priceChange >= 0 ? <TrendingUp size={16} /> : <TrendingDown size={16} />}
                    {Math.abs(priceChange)}%
                  </span>
                </div>
              </div>
              <div>
                <div className="text-3xl font-bold">${standardPrice}</div>
                <div className="text-green-100 text-sm">Standard Price (Calculated)</div>
              </div>
            </div>

            {/* RevPAR - New Metric */}
            <div className="bg-gradient-to-br from-yellow-500 to-yellow-600 rounded-xl p-6 text-white flex flex-col justify-between min-h-[140px] md:col-span-1">
              <div>
                <div className="flex items-center mb-2">
                  <Gauge size={24} />
                </div>
              </div>
              <div>
                <div className="text-3xl font-bold">${revPAR}</div>
                <div className="text-yellow-100 text-sm">RevPAR (Price x Occupancy)</div>
              </div>
            </div>

            {/* Deluxe Price */}
            <div className="bg-gradient-to-br from-fuchsia-500 to-fuchsia-600 rounded-xl p-6 text-white flex flex-col justify-between min-h-[140px] md:col-span-1"> 
              <div>
                <div className="flex items-center mb-2">
                  <DollarSign size={24} />
                </div>
              </div>
              <div>
                <div className="text-3xl font-bold">${deluxePrice}</div>
                <div className="text-fuchsia-100 text-sm">Deluxe Room Price</div>
              </div>
            </div>

            {/* Suite Price */}
            <div className="bg-gradient-to-br from-pink-500 to-pink-600 rounded-xl p-6 text-white flex flex-col justify-between min-h-[140px] md:col-span-1"> 
              <div>
                <div className="flex items-center mb-2">
                  <DollarSign size={24} />
                </div>
              </div>
              <div>
                <div className="text-3xl font-bold">${suitePrice}</div>
                <div className="text-pink-100 text-sm">Suite Room Price</div>
              </div>
            </div>
            
            {/* Occupancy Rate */}
            <div className="bg-gradient-to-br from-blue-500 to-blue-600 rounded-xl p-6 text-white flex flex-col justify-between min-h-[140px] md:col-span-1">
              <div>
                <div className="flex items-center justify-between mb-2">
                  <Users size={24} />
                  {isLosEnforced && (
                      <span className="text-xs font-semibold text-blue-100 bg-blue-700/50 px-2 py-1 rounded-full flex items-center gap-1">
                          <CalendarCheck size={12} /> LOS Enforced
                      </span>
                  )}
                </div>
              </div>
              <div>
                <div className="text-3xl font-bold">{occupancyRate}%</div>
                <div className="text-blue-100 text-sm">Current Occupancy Rate</div>
              </div>
            </div>
          </div>

          {/* AI Recommendation & Status Message */}
          {(aiRecommendation || message) && (
            <div className={`bg-indigo-50 border-l-4 rounded-lg p-4 md:p-6 mb-8 flex items-start gap-4 ${aiRecommendation && (aiRecommendation.includes('Failed') || aiRecommendation.includes('Error') || aiRecommendation.includes('API Key Missing')) ? 'border-red-600' : 'border-indigo-600'}`}>
              <Brain size={30} className={`${aiRecommendation && (aiRecommendation.includes('Failed') || aiRecommendation.includes('Error') || aiRecommendation.includes('API Key Missing')) ? 'text-red-600' : 'text-indigo-600'} flex-shrink-0 hidden sm:block`}/>
              <div>
                {aiRecommendation && (
                    <p className={`leading-relaxed mb-2 ${aiRecommendation.includes('Failed') || aiRecommendation.includes('Error') || aiRecommendation.includes('API Key Missing') ? 'text-red-700 font-medium' : 'text-gray-700'}`}>
                        {aiRecommendation}
                    </p>
                )}
                {aiSources.length > 0 && (
                    <div className="mt-3 pt-3 border-t border-indigo-200">
                        <p className="text-xs font-semibold text-indigo-700 mb-1">Sources (Grounding):</p>
                        <ul className="list-disc pl-5 text-xs text-gray-600 space-y-1">
                            {aiSources.map((source, index) => (
                                <li key={index}>
                                    <a href={source.uri} target="_blank" rel="noopener noreferrer" className="text-indigo-500 hover:text-indigo-600 underline truncate block max-w-full">
                                        {source.title || source.uri}
                                    </a>
                                </li>
                            ))}
                        </ul>
                    </div>
                )}
                {message && <p className="text-sm font-semibold text-gray-800 mt-2">{message}</p>}
            </div>
            </div>
          )}
          
          {/* Price Calibration Card */}
          <div className="bg-purple-50 border-2 border-purple-200 rounded-xl p-6 mb-8 flex flex-col md:flex-row items-center justify-between gap-4">
              <div className="flex items-center gap-4">
                  <Target size={30} className="text-purple-600 flex-shrink-0"/>
                  <div>
                      <h3 className="text-xl font-bold text-gray-800">Time-Series Base Price Calibration</h3>
                      <p className="text-sm text-gray-600">Run a simulated Exponential Smoothing model to optimize your core Base Price based on market history.</p>
                  </div>
              </div>

              <div className="flex flex-col sm:flex-row items-center gap-3 w-full md:w-auto">
                  {calibratedBasePrice && (
                      <div className="flex items-center gap-2 bg-purple-200 text-purple-800 px-3 py-2 rounded-lg font-semibold text-sm">
                          Recommended: <span className="text-lg font-extrabold">${calibratedBasePrice}</span>
                          <button
                            onClick={applyCalibratedPrice}
                            className="ml-2 bg-purple-600 text-white px-3 py-1 rounded-md hover:bg-purple-700 transition flex items-center gap-1"
                          >
                            <CheckCircle size={16} /> Apply
                          </button>
                      </div>
                  )}
                  <button
                      onClick={runPriceCalibration}
                      disabled={isCalibrating || !isAuthReady} 
                      className="bg-purple-600 text-white px-6 py-3 rounded-lg hover:bg-purple-700 transition flex items-center gap-2 disabled:opacity-50 w-full sm:w-auto"
                  >
                      {isCalibrating ? <Loader2 className="animate-spin" size={20} /> : 'Run Calibration'}
                  </button>
              </div>
          </div>
          {/* END Price Calibration Card */}

          {/* MONTE CARLO SIMULATION CARD */}
          <div className="bg-red-50 border-2 border-red-200 rounded-xl p-6 mb-8 flex flex-col gap-4">
            <div className="flex items-center justify-between">
                <div className="flex items-center gap-4">
                    <Activity size={30} className="text-red-600 flex-shrink-0"/>
                    <div>
                        <h3 className="text-xl font-bold text-gray-800">Demand Variability Risk Simulation</h3>
                        <p className="text-sm text-gray-600">Run a **Monte Carlo** simulation over {SIMULATION_TRIALS} trials with $\pm {OCCUPANCY_STD_DEV}\%$ demand standard deviation to forecast risk.</p>
                    </div>
                </div>
                <button
                    onClick={runMonteCarloSimulation}
                    disabled={isSimulating}
                    className="bg-red-600 text-white px-6 py-3 rounded-lg hover:bg-red-700 transition flex items-center gap-2 disabled:opacity-50 w-full sm:w-auto"
                >
                    {isSimulating ? <Loader2 className="animate-spin" size={20} /> : 'Run Monte Carlo'}
                </button>
            </div>
            
            {simulationResults && (
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4 border-t border-red-200 pt-4 mt-2">
                    {/* Expected Price */}
                    <div className="bg-white p-4 rounded-lg shadow-md border-l-4 border-blue-500">
                        <p className="text-sm text-gray-500">Expected Price</p>
                        <p className="text-2xl font-bold text-blue-700">${simulationResults.expectedPrice}</p>
                        <p className="text-xs text-gray-500">Expected RevPAR: ${simulationResults.expectedRevPAR}</p>
                    </div>
                    {/* Worst Case */}
                    <div className="bg-white p-4 rounded-lg shadow-md border-l-4 border-red-500">
                        <p className="text-sm text-gray-500">Worst Case (10th Percentile)</p>
                        <p className="text-2xl font-bold text-red-700">${simulationResults.worstCasePrice}</p>
                        <p className="text-xs text-gray-500">Worst RevPAR: ${simulationResults.worstCaseRevPAR}</p>
                    </div>
                    {/* Best Case */}
                    <div className="bg-white p-4 rounded-lg shadow-md border-l-4 border-green-500">
                        <p className="text-sm text-gray-500">Best Case (90th Percentile)</p>
                        <p className="text-2xl font-bold text-green-700">${simulationResults.bestCasePrice}</p>
                        <p className="text-xs text-gray-500">Best RevPAR: ${simulationResults.bestCaseRevPAR}</p>
                    </div>
                </div>
            )}
          </div>
          {/* END MONTE CARLO SIMULATION CARD */}


          {/* Pricing Controls (Inputs) */}
          <h2 className="text-2xl font-semibold text-gray-800 mb-4">Pricing Inputs</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 mb-8">
            {/* Row 1 inputs... (sliders, selectors, etc.) */}
            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-2">Base Price: ${basePrice}</label>
              <input
                type="range" min="100" max="300" value={basePrice}
                onChange={(e) => {setBasePrice(Number(e.target.value)); setCalibratedBasePrice(null); setSimulationResults(null);}} 
                className="w-full h-2 bg-gray-200 rounded-lg appearance-none cursor-pointer"
              />
            </div>

            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-2">Occupancy Rate: {occupancyRate}%</label>
              <input
                type="range" min="0" max="100" value={occupancyRate}
                onChange={(e) => {setOccupancyRate(Number(e.target.value)); setSimulationResults(null);}}
                className="w-full h-2 bg-gray-200 rounded-lg appearance-none cursor-pointer"
              />
            </div>

            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-2">Season</label>
              <select
                value={seasonFactor}
                onChange={(e) => setSeasonFactor(Number(e.target.value))}
                className="w-full p-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-indigo-500"
              >
                {seasonOptions.map(season => (
                  <option key={season.factor} value={season.factor}>
                    {season.name} ({season.factor}x)
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-2">Event Impact: ${eventImpact}</label>
              <input
                type="range" min="0" max="100" value={eventImpact}
                onChange={(e) => setEventImpact(Number(e.target.value))}
                className="w-full h-2 bg-gray-200 rounded-lg appearance-none cursor-pointer"
              />
            </div>

            {/* Row 2 */}
            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-2">Competitor Price: ${competitorPrice}</label>
              <input
                type="range" min="100" max="300" value={competitorPrice}
                onChange={(e) => setCompetitorPrice(Number(e.target.value))}
                className="w-full h-2 bg-gray-200 rounded-lg appearance-none cursor-pointer"
              />
            </div>

            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-2">Day of Week</label>
              <select
                value={dayOfWeek}
                onChange={(e) => setDayOfWeek(e.target.value)}
                className="w-full p-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-indigo-500"
              >
                {daysOfWeek.map(day => (
                  <option key={day} value={day}>{day}</option>
                ))}
              </select>
            </div>
            
            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-2">Deluxe Premium: {deluxePremium}%</label>
              <input
                type="range" min="10" max="50" value={deluxePremium}
                onChange={(e) => setDeluxePremium(Number(e.target.value))}
                className="w-full h-2 bg-gray-200 rounded-lg appearance-none cursor-pointer"
              />
            </div>
            
            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-2">Suite Premium: {suitePremium}%</label>
              <input
                type="range" min="30" max="100" value={suitePremium}
                onChange={(e) => setSuitePremium(Number(e.target.value))}
                className="w-full h-2 bg-gray-200 rounded-lg appearance-none cursor-pointer"
              />
            </div>
          </div>
          
          <h2 className="text-2xl font-semibold text-gray-800 mb-4">Advanced Reliability & Constraint Inputs</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 mb-8">
            {/* Market City (NEW) */}
            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-2 flex items-center gap-1">
                <MapPin size={16} className="text-red-500"/> Market City (for AI Grounding)
              </label>
              <input
                type="text" 
                value={marketCity}
                onChange={(e) => setMarketCity(e.target.value)}
                placeholder="e.g. Chicago"
                className="w-full p-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-indigo-500"
              />
            </div>
            
            {/* Lead Time */}
            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-2 flex items-center gap-1">
                <Clock size={16} className="text-indigo-500"/> Lead Time: {leadTime} Days Until Stay
              </label>
              <input
                type="range" min="1" max="120" value={leadTime}
                onChange={(e) => setLeadTime(Number(e.target.value))}
                className="w-full h-2 bg-gray-200 rounded-lg appearance-none cursor-pointer"
              />
            </div>
            
            {/* Competitor Weighting (Elasticity) */}
            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-2">Competitor Weight: {competitorWeight}% Elasticity</label>
              <input
                type="range" min="0" max="50" step="1" value={competitorWeight}
                onChange={(e) => setCompetitorWeight(Number(e.target.value))}
                className="w-full h-2 bg-yellow-200 rounded-lg appearance-none cursor-pointer"
              />
            </div>

            {/* Group Block Rooms */}
            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-2">Group Blocks: {groupBlockRooms} / {TOTAL_ROOMS} Rooms</label>
              <input
                type="range" min="0" max={TOTAL_ROOMS / 2} step="5" value={groupBlockRooms}
                onChange={(e) => setGroupBlockRooms(Number(e.target.value))}
                className="w-full h-2 bg-fuchsia-200 rounded-lg appearance-none cursor-pointer"
              />
            </div>

            {/* Min LOS Premium */}
            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-2">Min LOS Premium: {minLosPremium}% (Applied at {MIN_LOS_OCCUPANCY_THRESHOLD}% Occ)</label>
              <input
                type="range" min="0" max="20" step="1" value={minLosPremium}
                onChange={(e) => setMinLosPremium(Number(e.target.value))}
                className="w-full h-2 bg-blue-200 rounded-lg appearance-none cursor-pointer"
              />
            </div>

            {/* Min Price Cap */}
            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-2">Minimum Price Cap: ${minPriceCap}</label>
              <input
                type="range" min="50" max="300" value={minPriceCap}
                onChange={(e) => setMinPriceCap(Number(e.target.value))}
                className="w-full h-2 bg-red-200 rounded-lg appearance-none cursor-pointer"
              />
            </div>

            {/* Max Price Cap */}
            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-2">Maximum Price Cap: ${maxPriceCap}</label>
              <input
                type="range" min="300" max="800" value={maxPriceCap}
                onChange={(e) => setMaxPriceCap(Number(e.target.value))}
                className="w-full h-2 bg-green-200 rounded-lg appearance-none cursor-pointer"
              />
            </div>
          </div>
          
          {/* USER ID DISPLAY */}
          <div className="text-sm text-gray-500 mb-8 border-t border-gray-200 pt-4">
              Your User ID (for collaboration): <span className="font-mono text-gray-700 break-all">{userId || 'Authenticating...'}</span>
          </div>
          
          {/* PRIVATE SCENARIOS */}
          <h2 className="text-2xl font-semibold text-gray-800 mb-4 flex items-center gap-2">
            <ListChecks size={24} className="text-purple-600"/> Your Saved Pricing Scenarios (Private)
          </h2>
          <div className="overflow-x-auto mb-8">
            {scenarios.length === 0 ? (
              <p className="text-gray-500 p-4 border border-gray-200 rounded-lg bg-gray-50">No saved scenarios yet. Adjust your inputs and click 'Save Scenario' to store the current configuration.</p>
            ) : (
              <table className="min-w-full divide-y divide-gray-200 rounded-lg overflow-hidden border">
                <thead className="bg-gray-100">
                  <tr>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Time Saved</th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Price</th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Occupancy</th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Lead Time</th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">RevPAR</th>
                    <th className="px-6 py-3 text-right text-xs font-medium text-gray-500 uppercase tracking-wider">Actions</th>
                  </tr>
                </thead>
                <tbody className="bg-white divide-y divide-gray-200">
                  {scenarios.map((scenario) => (
                    <tr key={scenario.id} className="hover:bg-indigo-50 transition duration-150">
                      <td className="px-6 py-4 whitespace-nowrap text-sm font-medium text-gray-900">
                        {getDateString(scenario.timestamp)} {getTimeString(scenario.timestamp)}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm text-green-600 font-bold">${scenario.standardPrice}</td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-700">{scenario.occupancyRate}%</td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-700">{scenario.leadTime} days</td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm text-yellow-600 font-medium">${scenario.revPAR}</td>
                      <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-medium flex justify-end gap-2">
                        <button
                          onClick={() => loadScenario(scenario)}
                          className="text-indigo-600 hover:text-indigo-900 bg-indigo-100 p-2 rounded-lg text-xs font-semibold"
                        >
                          Load
                        </button>
                         <button
                          onClick={() => deleteScenario(scenario.id)}
                          className="text-red-600 hover:text-red-900 bg-red-100 p-2 rounded-lg text-xs font-semibold"
                        >
                          <Trash2 size={16} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          
          {/* PUBLIC PRICING FEED */}
          <h2 className="text-2xl font-semibold text-gray-800 mb-4 flex items-center gap-2">
            <Globe size={24} className="text-blue-600"/> Live Public Pricing Feed (Last 10 Entries)
          </h2>
          <div className="overflow-x-auto mb-8">
            {publicFeed.length === 0 ? (
              <p className="text-gray-500 p-4 border border-gray-200 rounded-lg bg-gray-50">No public scenarios available. Check the 'Publish to Feed' box when saving to share your data.</p>
            ) : (
              <table className="min-w-full divide-y divide-gray-200 rounded-lg overflow-hidden border">
                <thead className="bg-gray-100">
                  <tr>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Time</th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">City</th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Price</th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Occ.</th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">RevPAR</th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Publisher ID</th>
                  </tr>
                </thead>
                <tbody className="bg-white divide-y divide-gray-200">
                  {publicFeed.map((feedItem) => (
                    <tr key={feedItem.id} className="hover:bg-blue-50 transition duration-150">
                      <td className="px-6 py-4 whitespace-nowrap text-sm font-medium text-gray-900">
                        {getTimeString(feedItem.timestamp)}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-700">{feedItem.marketCity}</td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm text-green-600 font-bold">${feedItem.standardPrice}</td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-700">{feedItem.occupancyRate}%</td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm text-yellow-600 font-medium">${feedItem.revPAR}</td>
                      <td className="px-6 py-4 whitespace-nowrap text-xs text-gray-500 font-mono break-all">{feedItem.publisherId}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          


          {/* Charts - COMPLETED SECTION */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-gray-50 rounded-xl p-6">
              <h3 className="text-xl font-bold text-gray-800 mb-4 flex items-center gap-2">
                <TrendingUp size={20} className="text-green-600"/> Price & Competitor Trend Analysis
              </h3>
              <ResponsiveContainer width="100%" height={300}>
                <LineChart data={priceHistory} margin={{ top: 5, right: 20, left: -10, bottom: 5 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e0e0e0" />
                  <XAxis dataKey="day" stroke="#6b7280" />
                  <YAxis yAxisId="left" stroke="#10b981" domain={['auto', 'auto']} />
                  <Tooltip 
                    contentStyle={{ borderRadius: '8px', border: 'none', boxShadow: '0 4px 6px rgba(0,0,0,0.1)' }}
                    formatter={(value, name) => [`$${value}`, name.replace('price', 'Calculated Price')]}
                  />
                  <Legend />
                  <ReferenceLine y={minPriceCap} yAxisId="left" stroke="red" strokeDasharray="3 3" label={{ position: 'top', value: `Min Cap: $${minPriceCap}`, fill: 'red', fontSize: 10 }} />
                  <ReferenceLine y={maxPriceCap} yAxisId="left" stroke="green" strokeDasharray="3 3" label={{ position: 'bottom', value: `Max Cap: $${maxPriceCap}`, fill: 'green', fontSize: 10 }} />
                  <Line 
                    yAxisId="left" 
                    type="monotone" 
                    dataKey="price" 
                    name="Calculated Standard Price" 
                    stroke="#10b981" 
                    strokeWidth={3} 
                    dot={{ r: 4 }} 
                    activeDot={{ r: 8 }} 
                  />
                  <Line 
                    yAxisId="left" 
                    type="monotone" 
                    dataKey="competitor" 
                    name="Competitor Price" 
                    stroke="#ef4444" 
                    strokeWidth={2} 
                    dot={false} 
                    strokeDasharray="5 5"
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>

            <div className="bg-gray-50 rounded-xl p-6">
              <h3 className="text-xl font-bold text-gray-800 mb-4 flex items-center gap-2">
                <Users size={20} className="text-blue-600"/> RevPAR & Occupancy Comparison
              </h3>
              <ResponsiveContainer width="100%" height={300}>
                <BarChart data={priceHistory} margin={{ top: 5, right: 20, left: -10, bottom: 5 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e0e0e0" />
                  <XAxis dataKey="day" stroke="#6b7280" />
                  <YAxis yAxisId="occupancy" orientation="left" stroke="#3b82f6" tickFormatter={(value) => `${value}%`} />
                  <YAxis yAxisId="revpar" orientation="right" stroke="#fbbf24" />
                  <Tooltip 
                    contentStyle={{ borderRadius: '8px', border: 'none', boxShadow: '0 4px 6px rgba(0,0,0,0.1)' }}
                    formatter={(value, name, props) => {
                      if (props.payload && props.payload.dataKey === 'occupancy') return [`${value}%`, name];
                      return [`$${value}`, name];
                    }}
                  />
                  <Legend />
                  <Bar 
                    yAxisId="occupancy" 
                    dataKey="occupancy" 
                    name="Occupancy Rate" 
                    fill="#3b82f6" 
                    barSize={20} 
                    radius={[10, 10, 0, 0]}
                  />
                  <Line 
                    yAxisId="revpar" 
                    type="monotone" 
                    dataKey="revPAR" 
                    name="RevPAR ($)" 
                    stroke="#fbbf24" 
                    strokeWidth={3} 
                    dot={{ r: 4 }}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

// Top-level component simplified for purely client-side operation
const App = () => {
  const [showWelcome, setShowWelcome] = useState(true);

  const handleContinue = () => {
    setShowWelcome(false);
  };

  if (showWelcome) {
    return <WelcomeScreen onContinue={handleContinue} />;
  }

  // Render the main engine (no props passed)
  return <HotelPricingEngine />;
};

export default App;