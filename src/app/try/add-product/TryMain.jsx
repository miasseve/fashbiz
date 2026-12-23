"use client";
import React, { useEffect } from "react";
import FirstStep from "@/app/dashboard/add-product/components/FirstStep";
import TrySecondStep from "./TrySecondStep";
import ProgressBar from "@/app/dashboard/add-product/components/ProgressBar";
import { setCurrentStep } from "@/features/productSlice";
import { useSelector, useDispatch } from "react-redux";
import Link from "next/link";
import PersistedState from "@/components/PersistedState";

const TryMainContent = () => {
  const dispatch = useDispatch();
  const currentStep = useSelector((state) => state.product.currentStep);

  useEffect(() => {
    dispatch(setCurrentStep(1));
  }, [dispatch]);

  const handleSaveUrl = () => {
    dispatch(setCurrentStep(currentStep + 1));
  };

  const handleBackStep = () => {
    if (currentStep > 1) {
      dispatch(setCurrentStep(currentStep - 1));
    }
  };

  const handleAddMoreProducts = () => {
    dispatch(setCurrentStep(1));
  };

  const steps = ["Upload Photos", "Product Details"];

  /** The photo screen is step 1 here, unlike the dashboard where it is 2. */
  const PHOTO_STEP = 1;

  return (
    <div className="mx-auto lg:my-[10px] bg-white rounded-xl transition-all">
      {/* Demo Mode Banner */}
      <div className="bg-amber-50 border-b border-amber-200 px-4 py-3 rounded-t-xl">
        <div className="flex items-center justify-between max-w-7xl mx-auto">
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2">
              <svg className="w-5 h-5 text-amber-500" fill="currentColor" viewBox="0 0 20 20">
                <path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7-4a1 1 0 11-2 0 1 1 0 012 0zM9 9a1 1 0 000 2v3a1 1 0 001 1h1a1 1 0 100-2v-3a1 1 0 00-1-1H9z" clipRule="evenodd" />
              </svg>
              <span className="text-md font-medium text-amber-800">
                Demo Mode
              </span>
            </div>
            <span className="text-md text-amber-600 hidden sm:inline">
              • Add products & preview them live on the test store
            </span>
          </div>
          <Link
            href="/register"
            className="group flex items-center gap-2 px-4 py-1.5 text-sm font-semibold text-white bg-pink-600 rounded-lg hover:bg-pink-700 transition-all duration-200"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 8l4 4m0 0l-4 4m4-4H3" />
            </svg>
            <span className="whitespace-nowrap !text-[14px]">Go Live</span>
          </Link>
        </div>
      </div>

      {/* Same as the dashboard wizard: the bar is gone from every step, not
          just the photo one, so it does not appear and disappear as you move
          through. The photo step carries dots by its Back/Next row.

      {currentStep !== PHOTO_STEP && (
        <ProgressBar currentStep={currentStep} steps={steps} />
      )}
      */}

      {currentStep === 1 && (
        <FirstStep
          handleSaveUrl={handleSaveUrl}
          handleBackStep={handleBackStep}
          steps={steps}
          currentStep={currentStep}
        />
      )}
      {currentStep === 2 && (
        <TrySecondStep
          handleBackStep={handleBackStep}
          handleAddMoreProducts={handleAddMoreProducts}
        />
      )}
    </div>
  );
};

// Same reason as the dashboard wizard: this one reads the persisted step too.
const TryMain = () => (
  <PersistedState>
    <TryMainContent />
  </PersistedState>
);

export default TryMain;
