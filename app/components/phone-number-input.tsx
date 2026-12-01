"use client";

import { useEffect, useRef, useState } from "react";
import { getCountries, getCountryCallingCode, parsePhoneNumberFromString, type CountryCode } from "libphonenumber-js";

const countryNames = new Intl.DisplayNames(["en"],{ type:"region" });
const countries = getCountries().map(country => ({
  country,
  name:countryNames.of(country) ?? country,
  callingCode:getCountryCallingCode(country),
})).sort((left,right) => left.name.localeCompare(right.name));

export function PhoneNumberInput({ name, defaultValue = "", required = true, onChange }:{
  name:string;
  defaultValue?:string;
  required?:boolean;
  onChange?:(value:string) => void;
}) {
  const parsed = defaultValue ? parsePhoneNumberFromString(defaultValue) : undefined;
  const [country,setCountry] = useState<CountryCode>(parsed?.country ?? "IN");
  const [countryOpen,setCountryOpen] = useState(false);
  const [countrySearch,setCountrySearch] = useState("");
  const [nationalNumber,setNationalNumber] = useState(parsed?.nationalNumber ?? "");
  const phoneInput = useRef<HTMLInputElement>(null);
  const phone = parsePhoneNumberFromString(nationalNumber,country);
  const value = phone?.isValid() ? phone.number : "";
  const selectedCountryName = countryNames.of(country) ?? country;
  const selectedCallingCode = getCountryCallingCode(country);
  const matchingCountries = countries.filter(item =>
    `${item.name} ${item.country} ${item.callingCode}`.toLowerCase().includes(countrySearch.trim().toLowerCase()));
  function parsedValue(nextNumber:string,nextCountry:CountryCode) {
    const nextPhone = parsePhoneNumberFromString(nextNumber,nextCountry);
    return nextPhone?.isValid() ? nextPhone.number : "";
  }
  useEffect(() => {
    phoneInput.current?.setCustomValidity(nationalNumber.trim() && !value ? "Enter a valid mobile number." : "");
  },[nationalNumber,value]);

  return <>
    <div className="phone-number-fields">
      <div className="phone-country-picker">
        <button type="button" className="phone-country-trigger" aria-haspopup="listbox" aria-expanded={countryOpen}
          aria-label={`Country calling code: ${selectedCountryName} +${selectedCallingCode}`}
          onClick={() => { setCountryOpen(!countryOpen);setCountrySearch(""); }}>
          {selectedCountryName} (+{selectedCallingCode})
        </button>
        {countryOpen && <div className="phone-country-menu">
          <input autoFocus type="search" aria-label="Search countries" placeholder="Search by country name"
            value={countrySearch} onChange={event => setCountrySearch(event.target.value)} />
          <div className="phone-country-options" role="listbox" aria-label="Countries">
            {matchingCountries.map(item => <button type="button" role="option" aria-selected={item.country === country}
              className="phone-country-option" key={item.country} onClick={() => {
                setCountry(item.country);
                setCountryOpen(false);
                const nextValue = parsedValue(nationalNumber,item.country);
                phoneInput.current?.setCustomValidity(nationalNumber.trim() && !nextValue ? "Enter a valid mobile number." : "");
                onChange?.(nextValue);
              }}>{item.name} (+{item.callingCode})</button>)}
            {!matchingCountries.length && <p className="phone-country-empty">No countries match that search.</p>}
          </div>
        </div>}
      </div>
      <input ref={phoneInput} type="tel" autoComplete="tel-national" inputMode="tel" value={nationalNumber}
        onChange={event => {
          const nextNumber = event.currentTarget.value;
          const nextValue = parsedValue(nextNumber,country);
          event.currentTarget.setCustomValidity(nextNumber.trim() && !nextValue ? "Enter a valid mobile number." : "");
          setNationalNumber(nextNumber);onChange?.(nextValue);
        }}
        required={required} aria-required={required} aria-invalid={Boolean(nationalNumber.trim() && !value) || undefined}
        maxLength={32} placeholder="Mobile number" />
    </div>
    <input type="hidden" name={name} value={value} />
  </>;
}
